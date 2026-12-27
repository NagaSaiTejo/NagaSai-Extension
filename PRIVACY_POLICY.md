# NagaSai AI privacy policy

Applies to NagaSai AI version 1.1.4

## Chrome Web Store Limited Use

NagaSai AI’s use and transfer of information received through Google APIs, including Chrome extension APIs, adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including its Limited Use requirements.

NagaSai AI uses this information only to provide or improve the browsing assistance described in this policy. For example, it uses tab information to match a conversation to a page and sends included page content to your selected AI service to answer your question. NagaSai AI does not sell user data or use it for personalized advertising, credit assessments or lending decisions.

## Optional clipboard controls

Selecting **Copy** on a response or code block writes that content to your clipboard. The separate **copy/paste** switch remembers your choice for a site across matching tabs. Chrome local extension storage holds enabled site origins (or local file URLs for permitted files) and tab IDs with their activation state. Turning the switch off removes the saved site preference.

When enabled, the extension uses Chrome's scripting permission to run bundled code in the page and accessible embedded frames. It uses frame navigation events to apply the setting to newly loaded frames. It adjusts selection behavior and handles copy, paste, cut and context-menu events, which can change how the site's own controls work.

The clipboard feature processes selected text during copy and plain text supplied by the browser during paste. This handling happens locally. It does not keep a clipboard history or send clipboard events to AI providers. A website can receive text you paste into its fields. Text you include in a chat or page context is subject to the data practices below.

## What stays in Chrome

NagaSai AI uses Chrome extension storage for preferences, model choices, favorites, saved conversations, attachment names, pins, provider catalog results and daily usage estimates. Tab identifiers and page URLs without fragments are used in session storage to associate conversations with pages. The extension reads tab titles and URLs to offer tab comparison.

Newly saved API keys are stored on this device by default. Existing synced settings can still be read. If you enable key sync when saving, Chrome can synchronize credentials across devices signed into your account. Saving with sync off stores keys locally and removes the synchronized copy. Extension storage is not a password vault.

Saved chats include prompts and model responses. They can contain quotes from pages or documents and text you selected. New saved chat records omit raw attachments and screenshots. Temporary chats stay in memory in the current view. Usage counters can still be updated. They include local daily totals and the most recent token counts per model when provided, without storing image contents in usage records.

## What leaves the device

If you use voice input, Chrome's speech recognition service may process microphone audio remotely. The resulting text appears in the chat input for review.

The extension contacts supported provider catalog endpoints using configured credentials to check availability. Catalog checks can occur when opening chat or refreshing availability and do not require a chat prompt.

When you send a request, the chosen API provider or custom endpoint receives the prompt, recent conversation context, relevant instructions and any included content. This can include page titles, page URLs, excerpts, image sheets, transcript text, selected text, content from selected tabs, attachments and screenshots. Provider tests can send sample requests. A routing service may forward requests to an upstream model provider. These services apply their own retention, training and billing policies. Review those policies before sending private data.

Page context can be switched off. The extension uses safeguards for some checkout pages and sensitive inputs, but personal details may still appear in page text or visuals. With Include page context on, each message automatically includes accessible page text and can include images from below the viewport even when the question does not mention images. Manual attachments take priority. It does not scroll or take a screenshot. To read deferred pictures the extension may request up to eight static image files from the current site without sending cookies or following redirects. The site may see these requests. A manual screen selection begins with a local capture of the visible tab. Check the selected area before sending. Hiding chat does not ensure that screen sharing or recording excludes it.

## Your controls

- Disable the extension on specified domains or prevent automatic context reading in **Settings → Privacy & storage**. These controls do not redact information you manually include.
- Use **Chats** to remove saved conversations or set inactive chat expiry. The default keeps chats until deleted. Temporary chat avoids saving a new conversation locally.
- Change stored keys in Settings. Revoke compromised keys directly with the issuing provider.
- Local deletion cannot remove data already received by a provider. Contact that provider about its retention and deletion options.

Contact **tejonagasai@gmail.com** with privacy questions.
