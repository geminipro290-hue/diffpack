/**
 * Offline, best-effort masking for review copies. Never log matches or modify input files.
 * Keep patterns on a single physical line so they cannot consume the next diff prefix.
 */
const mask = "[REDACTED]";
const withheld = "[REDACTED] Content withheld because a possible multiline secret was detected.\n";

// A key or a block value can span multiple nonadjacent Git hunks. Withhold the
// entire body when we cannot tell which lines belong to it, even for an end marker.
const privateKeyBoundary =
  /-----[ \t]*(?:BEGIN|END)[ \t]+(?:[A-Z0-9-]+[ \t]+){0,4}PRIVATE KEY(?: BLOCK)?[ \t]*-----/i;
const keyLabel =
  /(?:password|passwd|passphrase|apikey|token|secret|secretkey|secretaccesskey|accesskeyid|privatekey|accountkey|connectionstring|databaseurl|dburl)$|^(?:pwd|dbpass|authorization|proxyauthorization|xauthkey)$/;
const assignment =
  /\b([a-z_][\w-]{0,95})["'`]?[ \t]*(?::[ \t]*string[ \t]*=|:(?!:)|=(?![=>]))[ \t]*/gi;
const reference =
  /^(?:\$\{[\w.]+\}|\$[a-z_]\w*|(?:process|import\.meta)\.env\.[\w]+|\[REDACTED\]|<placeholder>)$/i;
// Sticky matchers start at the first value character, never at a later field.
const lookup = /(?:\$\{[\w.]+\}|os\.getenv\(["']\w+["']\))(?=[ \t]*(?:[,;}\r\n]|$))/y;
const continued = /[ \t]*(?:\+|\|\||\?\?)/y;
const bare = /[^\r\n,;}&"'`]+/y;
const scheme = /^(?:Bearer|Basic)[ \t]+/i;

function endOfLiteral(text: string, start: number, quote: string): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === quote) return i;
    if (text[i] === "\r" || text[i] === "\n") break;
    if (text[i] === "\\" && text[i + 1] !== "\r" && text[i + 1] !== "\n") i++;
  }
  return -1;
}

// Return null when a replacement on this line alone could expose the continuation.
function maskAssignments(text: string): string | null {
  let output = "";
  let cursor = 0;
  assignment.lastIndex = 0;
  for (let field = assignment.exec(text); field; field = assignment.exec(text)) {
    const name = (field[1] ?? "").replaceAll(/[-_]/g, "").toLowerCase();
    if (!keyLabel.test(name)) continue;
    const start = assignment.lastIndex;
    const quote = text[start];
    if (!quote) continue;
    if (quote === "\n" || quote === "\r") return null;
    if (quote === "'" || quote === '"' || quote === "`") {
      const end = endOfLiteral(text, start, quote);
      if (end < 0 || text.startsWith(quote.repeat(3), start)) return null;
      continued.lastIndex = end + 1;
      if (continued.test(text)) return null;
      const value = text.slice(start + 1, end);
      assignment.lastIndex = end + 1;
      if (!value || reference.test(value)) continue;
      output += text.slice(cursor, start + 1) + mask;
      cursor = end;
      continue;
    }
    lookup.lastIndex = start;
    if (lookup.test(text)) {
      assignment.lastIndex = lookup.lastIndex;
      continue;
    }
    bare.lastIndex = start;
    const value = bare.exec(text)?.[0].trimEnd() ?? "";
    if (!value) continue;
    if (/^[|>][-+0-9]*(?:[ \t]+#.*)?$/.test(value) || value.endsWith("\\")) return null;
    if (
      reference.test(value) ||
      /^(?:null|undefined|string|number|boolean|true|false)$/.test(value)
    )
      continue;
    // A reference with a literal fallback must not leave the fallback in the clear.
    const end = start + value.length;
    if (/(?:\|\||\?\?|\bor|\()$/.test(value)) return null;
    if (value.endsWith("+") && /["'`]/.test(text[bare.lastIndex] ?? "")) return null;
    // Source token metrics are common in LLM projects. Only exempt numeric metrics.
    if (/^(?:bytes|chars|characters|cost)pertoken$/.test(name) && /^\d+(?:\.\d+)?$/.test(value))
      continue;
    const auth = name.endsWith("authorization") ? (scheme.exec(value)?.[0] ?? "") : "";
    output += text.slice(cursor, start) + auth + mask;
    cursor = end;
    assignment.lastIndex = end;
  }
  return output + text.slice(cursor);
}

// Explicit token prefixes, not arbitrary high-entropy strings or Git object IDs.
const provider =
  /\b(?:(?:gh[pousr]_|github_pat_|glpat-|xox[baprs]-|sk-(?:proj-)?|[rs]k_(?:live|test)_|whsec_)[a-zA-Z0-9_-]{12,}|AIza[\w-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]{6,})/g;
const userInfo = /(\b[a-z][a-z\d+.-]{0,31}:\/\/)[^\s/"'`?#@]+(?:@[^\s/"'`?#@]+)*@/gi;

/** An ambiguous body returns null so Git can also withhold the other hunks. */
function screen(text: string): string | null {
  if (privateKeyBoundary.test(text)) return null;
  // Mask the user info first, even when the username also resembles a field name.
  const safe = maskAssignments(text.replace(userInfo, `$1${mask}@`));
  if (safe === null) return null;
  return safe
    .replace(/(\bBearer[ \t]+)[a-zA-Z0-9._~+/-]+=*/gi, `$1${mask}`)
    .replace(provider, mask);
}

export function redactText(text: string): string {
  return screen(text) ?? withheld;
}

/** Keep hunk boundaries, line prefixes, line endings and Git's range information. */
export function redactPatch(header: string, hunks: string[]): { header: string; hunks: string[] } {
  const cleaned: string[] = [];
  for (const hunk of hunks) {
    const safe = screen(hunk);
    if (safe === null) return { header: header + withheld, hunks: [] };
    cleaned.push(safe);
  }
  return { header, hunks: cleaned };
}
