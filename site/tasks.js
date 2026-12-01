// The GFM parser drops source positions in nested lists and blockquotes.
// Probe the checked bit of each candidate without changing Markdown structure.
export function taskOffsets(marked, source, tokens) {
  function checkboxes(tree) {
    const result = [];
    marked.walkTokens(tree, (token) => {
      if (token.type === 'checkbox') result.push(token);
    });
    return result;
  }

  const tasks = checkboxes(tokens);
  const offsets = new Map();
  if (!tasks.length) return offsets;

  // Match the bundled Marked list marker and the label required by listIsTask.
  const marker = /(?<=(?:[-*+]|\d{1,9}[.)])[ \t]+)\[[ xX]\](?=[ \t]+\S)/g;
  const candidates = Array.from(source.matchAll(marker), (match) => match.index + 1);
  const passes = Math.ceil(Math.log2(candidates.length + 1));
  // Bound repeated parsing independently of the maximum decoded document size.
  if (source.length * passes > 4 * 1024 * 1024) return offsets;
  const ids = tasks.map(() => 0);
  for (let bit = 1; bit <= candidates.length; bit *= 2) {
    let index = 0;
    const probe = source.replace(marker, () => (++index & bit) ? '[x]' : '[ ]');
    const probed = checkboxes(marked.lexer(probe));
    if (probed.length !== tasks.length) return offsets;
    probed.forEach((token, i) => {
      if (token.checked) ids[i] += bit;
    });
  }

  if (ids.some((id) => !id || id > candidates.length) || new Set(ids).size !== tasks.length) return offsets;
  tasks.forEach((token, i) => offsets.set(token, candidates[ids[i] - 1]));
  return offsets;
}

export function latestTaskUpdate(encode, commit, reportError, delay = 150) {
  let revision = 0;
  let timer;
  function cancel() {
    clearTimeout(timer);
    revision++;
  }
  function schedule(text, passphrase, hash) {
    cancel();
    const pending = revision;
    timer = setTimeout(async () => {
      try {
        const fragment = await encode(text, passphrase);
        if (pending === revision) commit(fragment, hash);
      } catch (error) {
        if (pending === revision) reportError(error, hash);
      }
    }, delay);
  }
  return { cancel, schedule };
}
