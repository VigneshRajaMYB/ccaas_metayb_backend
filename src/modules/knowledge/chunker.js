function splitByHeadings(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sections = [];
  let currentHeading = '';
  let buffer = [];

  for (const line of lines) {
    if (/^#{1,3}\s+/.test(line)) {
      const text = buffer.join('\n').trim();
      if (text) {
        sections.push({ heading: currentHeading, text });
      }
      currentHeading = line.trim();
      buffer = [line];
      continue;
    }
    buffer.push(line);
  }

  const tail = buffer.join('\n').trim();
  if (tail) {
    sections.push({ heading: currentHeading, text: tail });
  }
  return sections;
}

function splitOversizedText(text, maxChars, overlapChars) {
  if (text.length <= maxChars) return [text];

  const pieces = [];
  let start = 0;
  const safeOverlap = Math.min(overlapChars, Math.floor(maxChars / 2));

  while (start < text.length) {
    let end = Math.min(start + maxChars, text.length);

    if (end < text.length) {
      const slice = text.slice(start, end);
      const breakIdx = Math.max(slice.lastIndexOf('\n\n'), slice.lastIndexOf('\n'), slice.lastIndexOf(' '));
      if (breakIdx > Math.floor(maxChars * 0.4)) {
        end = start + breakIdx;
      }
    }

    const chunk = text.slice(start, end).trim();
    if (chunk) pieces.push(chunk);
    if (end >= text.length) break;

    start = Math.max(end - safeOverlap, start + 1);
  }

  return pieces;
}

/**
 * Split Markdown page content into heading-aware, overlapping chunks suitable for embeddings.
 */
export function chunkMarkdown({
  content,
  pageUrl,
  pageTitle = null,
  maxChars = 900,
  overlapChars = 150,
}) {
  const cleaned = (content || '').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) return [];

  const sections = splitByHeadings(cleaned);
  const chunks = [];
  let chunkIndex = 0;

  for (const section of sections) {
    const parts = splitOversizedText(section.text, maxChars, overlapChars);
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      const withHeading =
        i > 0 && section.heading && !part.startsWith(section.heading)
          ? `${section.heading}\n\n${part}`
          : part;
      const finalText = withHeading.trim();
      if (!finalText) continue;

      chunks.push({
        pageUrl,
        pageTitle,
        chunkIndex,
        content: finalText,
        tokenEstimate: Math.max(1, Math.ceil(finalText.length / 4)),
      });
      chunkIndex += 1;
    }
  }

  return chunks;
}
