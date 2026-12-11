// A small XML reader for DMN files. DOMParser is missing from Web Workers and Node, so the engine
// reads XML itself: elements, attributes, text, CDATA, comments and processing instructions, with
// namespaces resolved. A document type declaration is refused: DMN has no use for one, and
// entity definitions are how XML parsers are attacked.

export interface XmlElement {
  /** The namespace URI, '' when there is none. */
  readonly ns: string;
  /** The name without its prefix. */
  readonly name: string;
  /** Attributes without a prefix, by name. */
  readonly attributes: ReadonlyMap<string, string>;
  /** Attributes with a prefix, by `{namespace URI}name`. */
  readonly qualifiedAttributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlElement[];
  /** The element's own text, CDATA included, without that of its children. */
  readonly text: string;
}

export class XmlError extends Error {
  override readonly name = 'XmlError';
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const NAME = /[A-Za-z_À-￿][\w.\-·À-￿]*(?::[A-Za-z_À-￿][\w.\-·À-￿]*)?/y;
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(text: string, at: number): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);|&/g, (match, ref: string | undefined) => {
    if (ref === undefined) throw new XmlError(`A bare '&' in the text near position ${at}`);
    if (ref.startsWith('#')) {
      const code = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (code > 0x10ffff) throw new XmlError(`No character ${match} near position ${at}`);
      return String.fromCodePoint(code);
    }
    const entity = ENTITIES[ref];
    if (entity === undefined) throw new XmlError(`Unknown entity ${match} near position ${at}`);
    return entity;
  });
}

interface Open {
  qname: string;
  namespaces: Map<string, string>;
  rawAttributes: [string, string][];
  children: XmlElement[];
  text: string[];
}

/** Parses an XML document and returns its root element. */
export function parseXml(source: string): XmlElement {
  let pos = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const stack: Open[] = [];
  let root: XmlElement | undefined;

  const fail = (message: string): never => {
    throw new XmlError(`${message} at position ${pos}`);
  };
  const skipSpace = () => {
    while (pos < source.length && /\s/.test(source[pos] as string)) pos++;
  };
  const readName = (): string => {
    NAME.lastIndex = pos;
    const match = NAME.exec(source);
    if (!match) return fail('Expected a name');
    pos += match[0].length;
    return match[0];
  };
  const until = (end: string, what: string): string => {
    const at = source.indexOf(end, pos);
    if (at < 0) return fail(`Unterminated ${what}`);
    const content = source.slice(pos, at);
    pos = at + end.length;
    return content;
  };

  while (pos < source.length) {
    const lt = source.indexOf('<', pos);
    const textEnd = lt < 0 ? source.length : lt;
    if (textEnd > pos) {
      const text = source.slice(pos, textEnd);
      const top = stack.at(-1);
      if (top) top.text.push(decode(text, pos));
      else if (text.trim() !== '') fail('Text outside the root element');
      pos = textEnd;
      continue;
    }
    if (source.startsWith('<!--', pos)) {
      pos += 4;
      until('-->', 'comment');
    } else if (source.startsWith('<![CDATA[', pos)) {
      pos += 9;
      const text = until(']]>', 'CDATA section');
      const top = stack.at(-1);
      if (!top) fail('CDATA outside the root element');
      top?.text.push(text);
    } else if (source.startsWith('<?', pos)) {
      pos += 2;
      until('?>', 'processing instruction');
    } else if (source.startsWith('<!', pos)) {
      fail('A document type declaration is not accepted');
    } else if (source.startsWith('</', pos)) {
      pos += 2;
      const qname = readName();
      skipSpace();
      if (source[pos] !== '>') fail(`Expected '>' to close </${qname}`);
      pos++;
      const open = stack.pop();
      if (!open || open.qname !== qname) fail(`</${qname}> does not close <${open?.qname ?? ''}>`);
      const element = close(open as Open);
      const parent = stack.at(-1);
      if (parent) parent.children.push(element);
      else root = element;
    } else {
      if (root) fail('A second root element');
      pos++;
      const qname = readName();
      const rawAttributes: [string, string][] = [];
      for (;;) {
        const before = pos;
        skipSpace();
        if (source.startsWith('/>', pos) || source[pos] === '>') break;
        if (pos === before) fail(`Expected a space before an attribute of <${qname}>`);
        const name = readName();
        skipSpace();
        if (source[pos] !== '=') fail(`Expected '=' after ${name}`);
        pos++;
        skipSpace();
        const quote = source[pos];
        if (quote !== '"' && quote !== "'") return fail(`Expected a quoted value for ${name}`);
        pos++;
        const valueAt = pos;
        const raw = until(quote, `value of ${name}`);
        if (raw.includes('<')) fail(`A '<' in the value of ${name}`);
        if (rawAttributes.some(([n]) => n === name)) fail(`Attribute ${name} given twice`);
        // Attribute value normalisation: white space characters become spaces.
        rawAttributes.push([name, decode(raw.replace(/[\t\n\r]/g, ' '), valueAt)]);
      }
      const namespaces = new Map(stack.at(-1)?.namespaces ?? [['xml', XML_NS]]);
      for (const [name, value] of rawAttributes) {
        if (name === 'xmlns') namespaces.set('', value);
        else if (name.startsWith('xmlns:')) namespaces.set(name.slice(6), value);
      }
      const open: Open = { qname, namespaces, rawAttributes, children: [], text: [] };
      if (source.startsWith('/>', pos)) {
        pos += 2;
        const element = close(open);
        const parent = stack.at(-1);
        if (parent) parent.children.push(element);
        else root = element;
      } else {
        pos++;
        stack.push(open);
      }
    }
  }
  if (stack.length > 0) fail(`<${stack.at(-1)?.qname ?? ''}> is not closed`);
  if (!root) return fail('No root element');
  return root;

  function close(open: Open): XmlElement {
    const resolve = (qname: string, forAttribute: boolean): [string, string] => {
      const colon = qname.indexOf(':');
      if (colon < 0) return [forAttribute ? '' : (open.namespaces.get('') ?? ''), qname];
      const prefix = qname.slice(0, colon);
      const ns = open.namespaces.get(prefix);
      if (ns === undefined) return fail(`Undeclared namespace prefix '${prefix}' in ${qname}`);
      return [ns, qname.slice(colon + 1)];
    };
    const [ns, name] = resolve(open.qname, false);
    const attributes = new Map<string, string>();
    const qualifiedAttributes = new Map<string, string>();
    for (const [qname, value] of open.rawAttributes) {
      if (qname === 'xmlns' || qname.startsWith('xmlns:')) continue;
      const [attributeNs, local] = resolve(qname, true);
      if (attributeNs === '') attributes.set(local, value);
      else qualifiedAttributes.set(`{${attributeNs}}${local}`, value);
    }
    return {
      ns,
      name,
      attributes,
      qualifiedAttributes,
      children: open.children,
      text: open.text.join(''),
    };
  }
}
