function httpError(res,message) {
    const err = new Error('HTTP ' + res.status + ': ' + message);
    const retry = res.headers.get('retry-after');
    const reset = res.headers.get('x-ratelimit-reset-requests') || res.headers.get('x-ratelimit-reset');
    if(retry) err.reset = /^\d+$/.test(retry) ? new Date(Date.now()+Number(retry)*1000).toISOString() : retry;
    else if(reset) err.reset=reset;
    err.status=res.status;
    if(res.status===429 && retry){
        const until=/^\d+(?:\.\d+)?$/.test(retry)?Date.now()+Number(retry)*1000:Date.parse(retry);
        if(Number.isFinite(until) && until>Date.now())err.retryAt=until;
    }
    return err;
}

// ─── Key Fallback Wrapper ──────────────────────────────────────
async function withKeyFallback(providerName, keysStr, fn) {
    if (!keysStr) throw new Error(`${providerName} API Key is missing. Please add it in Settings.`);
    const keys = keysStr.split(',').map(k => k.trim()).filter(k => k);
    if (keys.length === 0) throw new Error(`${providerName} API Key is missing. Please add it in Settings.`);
    
    let lastError = null;
    for (let i = 0; i < keys.length; i++) {
        try {
            return await fn(keys[i]);
        } catch (err) {
            lastError = err;
            // Multiple keys can share the same project quota. Do not replay on throttling.
            if(err.status===429)throw err;
            if (err.name === 'AbortError' || err.name === 'TimeoutError' || err.message?.includes('user aborted')) {
                throw err;
            }
            if (i < keys.length - 1) {
                continue;
            }
        }
    }
    throw lastError;
}

// ─── Main Router ─────────────────────────────────────────────────────────────
export async function callLLM({ provider, model, messages, apiKeys = {}, onChunk = null, signal = null, usage = {} }) {
    // Trim system message if it's too large for general contexts
    const trimmed = messages.map(m => {
        if (m.role === 'system' && m.content.length > 25000) {
            return { ...m, content: m.content.slice(0, 25000) + '\n...[content truncated]' };
        }
        return m;
    });

    if (provider === 'google') {
        return withKeyFallback('Google Gemini', apiKeys.google, key => callGemini(model, trimmed, key, onChunk, signal, usage));
    } else if (provider === 'groq') {
        return withKeyFallback('Groq', apiKeys.groq, key => callOpenAIFormat(model, trimmed, key, 'https://api.groq.com/openai/v1/chat/completions', onChunk, signal, usage));
    } else if (provider === 'openai') {
        return withKeyFallback('OpenAI', apiKeys.openai, key => callOpenAIFormat(model, trimmed, key, 'https://api.openai.com/v1/chat/completions', onChunk, signal, usage));
    } else if (provider === 'openrouter') {
        return withKeyFallback('OpenRouter', apiKeys.openrouter, key => callOpenAIFormat(model, trimmed, key, 'https://openrouter.ai/api/v1/chat/completions', onChunk, signal, usage));
    } else if (provider === 'anthropic') {
        return withKeyFallback('Anthropic', apiKeys.anthropic, key => callAnthropic(model, trimmed, key, onChunk, signal, usage));
    } else if (provider === 'nvidia') {
        return withKeyFallback('NVIDIA NIM', apiKeys.nvidia, key => callOpenAIFormat(model, trimmed, key, 'https://integrate.api.nvidia.com/v1/chat/completions', onChunk, signal, usage));
    } else if (provider === 'custom') {
        if (!apiKeys.customUrl) throw new Error('Custom API URL is missing. Please add it in Settings.');
        const m = apiKeys.customModel || model || 'default';
        const customKeys = apiKeys.customKey?.trim();
        if (!customKeys) return callOpenAIFormat(m, trimmed, '', apiKeys.customUrl, onChunk, signal, usage);
        return withKeyFallback('Custom', customKeys, key => callOpenAIFormat(m, trimmed, key.trim(), apiKeys.customUrl, onChunk, signal, usage));
    }
    throw new Error(`Unsupported provider: ${provider}`);
}

// ─── Google Gemini API ──────────────────────────────────────────────────
async function callGemini(model, messages, apiKey, onChunk, signal = null, usage) {
    const useStream = typeof onChunk === 'function';

    const cleanKey = apiKey.replace(/^(Bearer\s+|Bearer)/i, '').replace(/\s/g, '');

    const systemParts = messages
        .filter(m => m.role === 'system')
        .map(m => ({ text: m.content }));

    const nonSystemMessages = messages.filter(m => m.role !== 'system');

    const rawContents = nonSystemMessages.map(m => {
        const parts = [];
        for (const image of m.image ? [m.image,...(m.continuationImages || [])] : []) {
            const prefix = image.split(',')[0];
            const base64Data = image.split(',')[1];
            const mimeType = prefix.match(/:(.*?);/)[1];
            parts.push({ inlineData: { mimeType, data: base64Data } });
        }
        if (m.content) parts.push({ text: m.content });
        else if (m.image) parts.push({ text: 'Please process this image.' });
        
        return {
            role: m.role === 'assistant' ? 'model' : 'user',
            parts
        };
    }).filter(c => c.parts.length > 0);

    const contents = [];
    for (const entry of rawContents) {
        if (contents.length > 0 && contents[contents.length - 1].role === entry.role) {
            contents[contents.length - 1].parts.push(...entry.parts);
        } else {
            contents.push({ role: entry.role, parts: [...entry.parts] });
        }
    }

    if (contents.length > 0 && contents[contents.length - 1].role === 'model') {
        contents.push({ role: 'user', parts: [{ text: 'Please continue.' }] });
    }

    const endpoint = useStream
        ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`
        : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    const requestBody = { contents };
    if (systemParts.length > 0) {
        requestBody.systemInstruction = { parts: systemParts };
    }

    const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cleanKey },
        body: JSON.stringify(requestBody),
        signal
    });
    if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw httpError(res, data?.error?.message || 'Gemini request failed');
    }

    if (useStream) return await readGeminiStream(res, onChunk, usage);

    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('');
    if (!text) throw new Error('Empty response from Gemini API.');
    return text;
}

// ─── Generic OpenAI Format (Groq, OpenAI, OpenRouter) ───────────────────
async function callOpenAIFormat(model, messages, apiKey, endpoint, onChunk, signal = null, usage) {
    if (!endpoint) throw new Error('API endpoint is missing.');

    const useStream = typeof onChunk === 'function';

    const formattedMessages = messages.map(m => {
        if (m.image) {
            return {
                role: m.role,
                content: [
                    { type: 'image_url', image_url: { url: m.image } },
                    { type: 'text', text: m.content || 'Please process this image.' }
                ]
            };
        }
        return { role: m.role, content: m.content };
    });

    const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {})
        },
        body: JSON.stringify({ model, messages: formattedMessages, stream: useStream }),
        ...(signal ? { signal } : {})
    });

    if (useStream) return await readStream(res, onChunk, usage);
    return await handleOpenAIResponse(res, usage);
}

// ─── Anthropic API ──────────────────────────────────────────────────────
async function callAnthropic(model, messages, apiKey, onChunk, signal = null, usage) {
    if (!apiKey) throw new Error('Anthropic API Key is missing. Please add it in Settings.');

    const useStream = typeof onChunk === 'function';
    let systemPrompt = '';
    const anthropicMessages = [];

    for (const m of messages) {
        if (m.role === 'system') {
            systemPrompt += m.content + '\n';
        } else {
            if (m.image) {
                const content = [];
                const match = m.image.match(/^data:(image\/[a-zA-Z]+);base64,(.*)$/);
                if (match) {
                    content.push({ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } });
                }
                content.push({ type: 'text', text: m.content || 'Please analyze this.' });
                anthropicMessages.push({ role: m.role, content });
            } else {
                anthropicMessages.push({ role: m.role, content: m.content });
            }
        }
    }

    const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
            model,
            system: systemPrompt.trim(),
            messages: anthropicMessages,
            max_tokens: 4096,
            stream: useStream
        }),
        ...(signal ? { signal } : {})
    });

    if (!res.ok) {
        let errMsg = `Anthropic API Error (HTTP ${res.status})`;
        try { const e = await res.json(); errMsg = e.error?.message || errMsg; } catch (_) {}
        throw httpError(res,errMsg);
    }

    if (useStream) return await readAnthropicStream(res, onChunk, usage);

    const data = await res.json();
    const text = data.content?.[0]?.text;
    if (!text) throw new Error('Empty response from Anthropic API.');
    return text;
}

// ─── Stream Readers ─────────────────────────────────────────────────────
async function readStream(res, onChunk, usage) {
    if (!res.ok) return await handleOpenAIResponse(res, usage);

    // Some compatible APIs return a regular JSON completion even when stream was
    // requested. Treat it as one chunk instead of showing an empty answer.
    if ((res.headers.get('content-type') || '').includes('application/json')) {
        const text = await handleOpenAIResponse(res, usage);
        if (text) onChunk(text, text);
        return text;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let buffer = '';

    while (true) {
        const { done, value } = await reader.read();
        if (done && !buffer) break;
        buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop(); // keep incomplete line in buffer

        for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') continue;
            try {
                const json = JSON.parse(data);
                readUsage(usage,json.usage || json.x_groq?.usage);
                const chunk = json.choices?.[0]?.delta?.content;
                if (chunk) {
                    fullText += chunk;
                    onChunk(chunk, fullText);
                }
            } catch (_) {}
        }
    }
    return fullText;
}

async function readGeminiStream(res, onChunk, usage) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let buffer = '';

    while (true) {
        const { done, value } = await reader.read();
        if (done && !buffer) break;
        buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            try {
                const json = JSON.parse(data);
                readUsage(usage,json.usageMetadata);
                const chunk = json.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('');
                if (chunk) {
                    fullText += chunk;
                    onChunk(chunk, fullText);
                }
            } catch (_) {}
        }
    }
    return fullText;
}

async function readAnthropicStream(res, onChunk, usage) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let fullText = '';
    let buffer = '';

    while (true) {
        const { done, value } = await reader.read();
        if (done && !buffer) break;
        buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            try {
                const json = JSON.parse(data);
                readUsage(usage,json.message?.usage || json.usage);
                if (json.type === 'content_block_delta') {
                    const chunk = json.delta?.text;
                    if (chunk) {
                        fullText += chunk;
                        onChunk(chunk, fullText);
                    }
                }
            } catch (_) {}
        }
    }
    return fullText;
}

// ─── Response Helper ───────────────────────────────────────────────────
async function handleOpenAIResponse(res, usage) {
    const contentType = res.headers.get('content-type') || '';

    if (!contentType.includes('application/json')) {
        if (res.status === 401) throw new Error('Invalid API key. Please check Settings.');
        if (res.status === 403) throw new Error('Access denied. Your key may not have permission for this model.');
        if (res.status === 429) throw httpError(res,'Rate limited. Please wait and try again.');
        if (res.status === 503) throw new Error('AI service temporarily unavailable. Try again shortly.');
        throw new Error(`API error (HTTP ${res.status}). Check your key in Settings.`);
    }

    if (!res.ok) {
        let errMsg = `AI API Error (HTTP ${res.status})`;
        try { const e = await res.json(); errMsg = e.error?.message || errMsg; } catch (_) {}
        throw httpError(res, errMsg);
    }

    const data = await res.json();
    readUsage(usage,data.usage);
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('Empty response from AI. Try again.');
    return content;
}

// Providers publish cumulative counts. Never sum repeated stream snapshots.
function readUsage(target,data){
    if(!target || !data)return;
    const input=data.promptTokenCount ?? data.prompt_tokens ?? data.input_tokens;
    const output=data.candidatesTokenCount ?? data.completion_tokens ?? data.output_tokens;
    const total=data.totalTokenCount ?? data.total_tokens;
    for(const [key,value] of Object.entries({input,output,total})){
        if(Number.isSafeInteger(value) && value>=0)target[key]=value;
    }
    if(data.input_tokens!=null || data.output_tokens!=null){
        if(target.input!=null && target.output!=null)target.total=target.input+target.output;
    }
}
