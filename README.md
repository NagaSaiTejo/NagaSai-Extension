# NagaSai AI for Chrome

Version 1.1.4 · Chrome Web Store upload package · Manifest V3

Ask about a webpage, read an image question, compare tabs or work with files in floating chat or the Chrome side panel. Bring your own API key. One configured provider is enough.

## First conversation

1. Open an ordinary webpage and click **S** at the bottom right or press **Alt+Shift+N**. The launcher appears once in the top document. Chrome restricts extensions on internal pages and some protected sites.
2. Open **Settings → API keys**. Paste a key in its provider row or use **Quick setup** at the bottom. Choose **This device only** or **Chrome Sync** below the provider fields. Click **Save keys** at the top to apply changes. Select **Back to chat** and select the provider. One key is enough.
3. Turn on **Include page context** for questions about the page. Try “Read the diagrams and answer each numbered question. Identify anything unreadable.” Turn it off for general chat. Attachments and recent conversation text still accompany the request.
4. For a specific picture, choose **Tools → Select screen area**, drag around it in the preview and check the attachment before sending. Use a vision model. Check the provider and model shown on the reply.
5. Open **How to use NagaSai AI** at the bottom of Settings for a quick reminder.

## Everyday controls

| Control | What it does |
| --- | --- |
| New | Starts fresh. Tabs and page navigations have separate conversations by default. URL fragment changes share the current conversation. |
| Chats | Search titles or messages, resume, rename or delete. Older shared history appears under Earlier conversations. |
| Trash icon | Immediately deletes the current conversation. Click Undo within about five seconds before typing or changing chats. Deleting from the saved chat list still asks for confirmation. |
| Temporary chat | Keeps the conversation in this view's memory. Select **Exit temporary** to discard temporary messages and resume the previous saved chat. Switching views or reloading can also discard temporary messages. Requests still reach the provider. |
| Copy, Pin, Edit, Regenerate | Copy an answer, find pins in Tools, edit a prompt as a new turn or replace the latest eligible answer. Reattach files when needed. |
| Tools → Compare tabs | Select up to three other tabs in the same window. Enable context. Their text accompanies the next request. Reselect any tab that navigated. |
| Tools → Find a model | Search configured choices. A filled star marks a favorite and influences automatic ranking. |
| Tools → Usage today | See request counts, requests with images and reported tokens by model. The latest response shows input, output and total tokens when supplied. Totals can include reasoning. Approximate text-only counts appear separately when usage is unavailable. Check the provider for actual costs and quotas. |
| Right-click selected text | Choose Ask NagaSai AI about selection. Enable selection actions in Chat preferences for an inline menu. |
| Side panel | Dock chat or return to floating mode. Drag the floating header to move it and resize from the corner. New pages start at the default size above the bottom-right launcher. |
| Theme and Chat preferences | Choose light, dark or system appearance, message size, streaming cadence and custom instructions. |
| Alt+Shift+N | Open or close chat. Assign it in chrome://extensions/shortcuts before enabling Hide the floating S in Chat preferences. |
| Alt+Shift+H | Toggle privacy mode. Verify the shared view yourself. Recording software can still capture the interface. |

## Copying code and text

Use **Copy** above a code block to copy just that block. The button confirms success or reports a failed copy. This works independently of the **copy/paste** switch.

The optional **copy/paste** switch enables plain-text clipboard handling for the current site across matching tabs. Chrome remembers your choice on this device. Turn it off on that site to restore normal handling. Use it where you have permission to copy and edit. It can change how a site's custom menus, selection and rich-text paste work.

Paste targets the focused field. Version 1.1.4 checks native read-only controls and the read-only settings exposed by Monaco, CodeMirror and Ace. Embedded editors are supported in accessible frames, including frames loaded later. Chrome can restrict some frames. If a tab reports an activation error, check the switch in that tab.

## How context works

- **Include page context** automatically reads the loaded page on each send without scrolling or screen capture. It shares up to 64,000 characters and accessible images even for short prompts. Longer pages use excerpts. Each additional tab contributes up to 6,000 characters. Turn it off for unrelated messages.
- The reader can combine up to 24 accessible images, canvases and inline SVGs into a numbered sheet. It also reads MathML. For deferred pictures, the reader can request up to eight same-origin static images without cookies or redirects. It skips files over 2 MB and requests that take longer than 3.5 seconds. Unloaded content, cross-origin frames, protected images and tiny text can be missed. Check important answers against the original.
- **Camera** captures the visible tab and **Select screen area** lets you crop it manually. Manual images take priority.
- On YouTube, open **Show transcript** and use the transcript prompts in Tools. Only loaded transcript text is available. There is no audio transcription.
- Upload or drop up to six files totaling 20 MB. Paste images with Ctrl+V. Each batch replaces the previous one. Supported inputs include images, PDF, DOCX, XLSX, PPTX, plain text, Markdown, CSV, JSON and logs. Office extraction focuses on text and cell values. Complex formatting, charts and embedded media can be lost.
- Document text has a 24,000-character budget. PDF reading covers up to 60 pages. Pages without text can use available image slots, up to six. Long chat history is shortened to about 12,000 characters. Prior image bodies are omitted.

## Models and availability

The model menu groups choices by cost. The label above it shows the selected category. Saving a key does not verify account credit or activate a paid plan.

| Label | What to expect |
| --- | --- |
| Free | OpenRouter free routes have usage limits. The separate Auto Router can charge. |
| Free tier | Eligible Gemini and Groq models offer limited free usage. A billed account may incur charges. |
| Paid | OpenAI and Claude need API credits or billing. ChatGPT subscriptions and OpenAI API billing are separate. |
| Check plan | Verify the model and account terms before sending. This includes custom endpoints. |
| May charge | Smart can choose a paid provider you approved. |

Gemini 3.6 Flash is manual-only after repeated connection failures. Two free OpenRouter routes returned repeated image errors, so automatic image selection skips those routes. If the only available route is paid, choose it explicitly. Text-only models prompt you to change models if page extraction finds a picture for a visual question. Your draft is restored if model selection fails.

Usage counts completed chat calls and errors recorded locally. Canceled requests and provider-side retries may be billed even when absent from the counter. Older estimates remain separate from reported totals.

Image sheets group multiple pictures into one request. Gemini can receive multiple sections in that request. Text and images count toward provider limits on every send. HTTP 429 stops key fallback. When the provider supplies Retry-After, the model waits until that time before becoming eligible again. No automatic resend occurs.

**Auto** stays within one provider. For **Smart**, open **Settings → Smart models & availability**, approve one or more configured providers, then select Smart. Removing a key makes that provider ineligible. A custom endpoint can work without a key. Smart considers the request, image compatibility, favorites, catalog results and recent errors. It selects one provider per request.

Catalog checks use saved credentials for supported providers and are cached for up to six hours. Use **Refresh catalogs** after account changes. A listing cannot confirm image support, available quota or cost. Automatic OpenRouter choices use free routes. Other providers and manual routes may bill your account. Test an ordinary text prompt and a sample picture before relying on a model. Hydrogen failed prior checks and its trial button was removed.

If a response fails, review the chosen model, quota and connection. For an unreadable picture, attach a closer crop. For an unavailable shortcut, review Chrome's shortcut assignments. If a page was open during an extension update, refresh it first. **Privacy & storage → Show diagnostic summary** shows version, view and catalog status. Never include keys in bug reports.

## Privacy and permissions

NagaSai AI follows the [Chrome Web Store Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use). It uses Chrome API data only to provide or improve its browsing assistance. It does not sell user data or use it for personalized advertising, credit assessments or lending decisions. See the [Limited Use statement](PRIVACY_POLICY.md#chrome-web-store-limited-use).

With **Include page context** on, your selected AI service can receive the page title, URL, accessible text and images with each message. Turn it off before sending a general question. Start a new chat if you also want to exclude earlier conversation text. **Temporary chat** keeps the conversation out of local chat history. Your provider still receives the request and applies its own data policies.

Use **Privacy & storage** to disable domains, prevent automatic page reading or expire inactive chats after 7, 30 or 90 days. Enter hostnames such as example.com, separated by commas or spaces. Rules include subdomains. Keep sensitive information out of screenshots, chats and attachments. See the [privacy policy](PRIVACY_POLICY.md).

Chrome storage holds preferences and chats. Tab and site access support page reading, tab comparison, visible capture and provider requests. The sidePanel permission enables docking. The contextMenus permission adds the selection action.

- **scripting** installs and removes the bundled clipboard handlers in matching tabs and accessible frames when you use the site switch.
- **webNavigation** tells the extension when an embedded frame finishes loading so it can apply the active tab's clipboard setting.

## Updating from 1.0.1

Update the existing listing. Keep the extension installed in the same Chrome profile. Refresh previously open pages after updating. Existing synced keys continue to use Chrome Sync. Your earlier chat stays in its original local record and opens from **Chats → Earlier conversations**. A new tab starts with its own chat.

If a previous model or provider is no longer offered, choose a replacement before sending. Check its cost first. Site-specific theme and opacity preferences depend on the original browser or site storage still being present.

## Install and test the development build

1. Extract the distribution ZIP or use the source folder containing manifest.json. Open chrome://extensions, enable Developer mode and select **Load unpacked**. For an existing unpacked copy, use **Reload** and refresh the test pages.
2. With Node.js 24, run `node tests/providers.mjs`, `node tests/workspace.mjs` and `node tests/browser.mjs` from the source folder. The browser runner uses an isolated Chrome profile. Set CHROME_PATH if Chrome is outside the default Windows location.
3. Review the [live checks and outstanding coverage](tests/live-results.md). Review the store permission disclosures and provider access for the accounts you support. Keep prior release packages for rollback.
