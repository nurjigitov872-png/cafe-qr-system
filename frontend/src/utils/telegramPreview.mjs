const entities = { amp: "&", lt: "<", gt: ">", quot: '"' };

export function telegramPreviewParts(html) {
  let bold = false;
  const parts = [];
  for (const fragment of html.split(/(<\/?b>)/)) {
    if (fragment === "<b>") bold = true;
    else if (fragment === "</b>") bold = false;
    else if (fragment) parts.push({
      bold,
      text: fragment.replace(/&(amp|lt|gt|quot);/g, (_, key) => entities[key]),
    });
  }
  return parts;
}
