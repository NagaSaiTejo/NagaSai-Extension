import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callLLM } from '../llm_manager.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
assert.equal(manifest.content_scripts[0].all_frames, false);
const messages = [{ role: 'system', content: 'Instructions' },
  { role: 'user', content: 'Q1 [Image 1]', image: 'data:image/jpeg;base64,YWJj' }];
for (const [provider, model] of [
  ['google', 'gemini-4-hydrogen'], ['google', 'gemini-helium'],
  ['groq', 'qwen/qwen3.8-27b'], ['openrouter', 'google/gemma-4-31b-it:free'],
  ['nvidia', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning']
]) {
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    let event;
    if (provider === 'google') {
      assert.ok(url.includes(model + ':streamGenerateContent'));
      assert.equal(body.contents[0].parts[0].inlineData.data, 'YWJj');
      assert.equal(body.contents[0].parts[1].inlineData.data,'ZGVm');
      assert.equal(body.contents[0].parts[2].text, messages[1].content);
      event = { candidates: [{ content: { parts: [
        { thought: true, text: 'internal' }, { text: 'Q1' }, { text: ' A' }
      ] } }] };
    } else {
      assert.equal(body.model, model);
      assert.equal(body.messages[1].content[0].image_url.url, messages[1].image);
      assert.equal(body.messages[1].content[1].text, messages[1].content);
      event = { choices: [{ delta: { content: 'Q1 A' } }] };
    }
    if(provider==='google')event.usageMetadata={promptTokenCount:100,candidatesTokenCount:4,totalTokenCount:124};
    else event.usage={prompt_tokens:100,completion_tokens:4,total_tokens:104};
    return new Response('data: ' + JSON.stringify(event) + '\n\n');
  };
  const usage={};
  assert.equal(await callLLM({ usage,provider, model, messages:provider==='google'?[messages[0],{...messages[1],continuationImages:['data:image/jpeg;base64,ZGVm']}]:messages, apiKeys: { [provider]: 'mock' },
    onChunk() {} }), 'Q1 A');
  assert.deepEqual(usage,{input:100,output:4,total:provider==='google'?124:104});
}
console.log('Provider request and streaming tests passed');

globalThis.window = {};
await import('../shared.js');
const api = window.NagaSaiShared;
const toggle = { checked: false };
const panel = { querySelector: () => toggle };
const manual = { content: 'Answer', image: 'manual' };
await api.addPageContext(panel, manual, () => assert.fail('Read page while off'));
assert.deepEqual(manual, { content: 'Answer', image: 'manual' });
toggle.checked = true;
const question = { content: 'How many?' };
await api.addPageContext(panel, question, visuals => {
  assert.equal(visuals, true);
  return { content: 'Q1', image: 'sheet', url: 'https://example.org/?private' };
});
assert.equal(question.image, 'sheet');
assert.match(question.content, /Q1/);
assert.doesNotMatch(question.content, /private/);
for (const side of [true, false]) {
  const html = api.buildPanelHTML(side);
  assert.ok(html.indexOf('id="ns-context"') > html.indexOf('id="nagasai-send-btn"'));
  assert.doesNotMatch(html, /ns-images|Hydrogen/);
}
let listener, onLost, starts=0, disconnected = 0, connections = 0;
globalThis.chrome = { runtime: { id:'test', connect() {
  connections++;
  return {
    onMessage: { addListener(fn) { listener = fn; } },
    onDisconnect: { addListener(fn) { onLost=fn; } },
    postMessage(msg) { starts++; assert.equal(msg.type, 'START_GENERATION'); },
    disconnect() { disconnected++; }
  };
} } };
const signal = new AbortController();
const payload = { provider: 'groq', model: 'qwen/qwen3.8-27b', messages };
await assert.rejects(api.streamReply({ ...payload, model: 'openai/gpt-oss-120b' }, signal.signal), /text-only/);
assert.equal(connections, 0);
const answer = api.streamReply(payload, signal.signal, () => {});
onLost();
await new Promise(r=>setTimeout(r,300));
assert.equal(starts,0);
listener({type:'READY'});
listener({type:'DONE', response:'OK'});
assert.equal(await answer, 'OK');
const empty = api.streamReply(payload, signal.signal, () => {});
listener({type:'READY'});
listener({type:'DONE', response:' '});
await assert.rejects(empty, /no answer/);
const cancelled = api.streamReply(payload, signal.signal, () => assert.fail('Late update'));
listener({type:'READY'});
signal.abort();
listener({type:'CHUNK', accumulated:'late'});
await assert.rejects(cancelled, {name:'AbortError'});
assert.equal(disconnected, 3);
assert.equal(connections, 4);
const interrupted=api.streamReply(payload,new AbortController().signal,()=>{});
listener({type:'READY'});
onLost();
await assert.rejects(interrupted,/Regenerate/);
assert.equal(starts,4);
assert.equal(api.interruptedReply('   ',true),'Stopped.');
assert.equal(api.interruptedReply('',false,Error('Oops')),'Oops');
assert.equal(api.interruptedReply('Partial\n',true),'Partial\nStopped.');
console.log('Stream cancellation, empty response and text-only guards passed');

let attempts=0;
globalThis.fetch=async()=>{
  attempts++;
  return new Response(JSON.stringify({error:{message:'Slow down'}}),{status:429,headers:{'Content-Type':'application/json','Retry-After':'60'}});
};
await assert.rejects(callLLM({provider:'google',model:'gemini-helium',messages,apiKeys:{google:'test1,test2'}}),
  error=>error.retryAt>Date.now() && api.requestError(error).includes('seconds'));
assert.equal(attempts,1);
console.log('429 stops multi-key retries and displays provider delay');
