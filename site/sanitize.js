// 描画用サニタイズ設定（DOMPurify を受け取る）。テストしやすいよう分離。
export const PURIFY_CONFIG = {
  FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'svg', 'math', 'link', 'meta'],
  FORBID_ATTR: ['style', 'srcset'],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|#|data:image\/(?:png|jpe?g|gif|webp);base64,)/i,
};
const hooked = new WeakSet();
export function sanitize(DOMPurify, html) {
  if (!hooked.has(DOMPurify)) { // input は type=checkbox（タスクリスト）のみ許可
    hooked.add(DOMPurify);
    DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
      if (node.tagName === 'INPUT' && data.attrName === 'type' && data.attrValue === 'checkbox') data.forceKeepAttr = true;
    });
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName !== 'INPUT') return;
      if (node.getAttribute('type') !== 'checkbox') { node.remove(); return; }
      const checked = node.hasAttribute('checked');
      for (const a of [...node.attributes]) node.removeAttribute(a.name);
      node.setAttribute('type', 'checkbox'); node.setAttribute('disabled', '');
      if (checked) node.setAttribute('checked', '');
    });
  }
  return DOMPurify.sanitize(html, PURIFY_CONFIG);
}
