import { describe, expect, it } from 'vitest';

import { parseXml, XmlError } from './xml.ts';

describe('parseXml', () => {
  it('resolves namespaces of elements and attributes', () => {
    const root = parseXml(
      '<?xml version="1.0"?><a xmlns="urn:x" xmlns:c="urn:c" id="1" c:ttl="2"><c:b/><d/></a>'
    );
    expect(root).toMatchObject({ ns: 'urn:x', name: 'a' });
    expect(root.attributes.get('id')).toBe('1');
    expect(root.qualifiedAttributes.get('{urn:c}ttl')).toBe('2');
    expect(root.children.map((c) => [c.ns, c.name])).toEqual([
      ['urn:c', 'b'],
      ['urn:x', 'd'],
    ]);
  });

  it('lets a nested declaration override an outer one', () => {
    const root = parseXml('<a xmlns="urn:x"><b xmlns="urn:y"><c/></b></a>');
    expect(root.children[0]?.children[0]?.ns).toBe('urn:y');
  });

  it('decodes entities and character references, and keeps CDATA as it is', () => {
    const root = parseXml(
      '<t a="&lt;&#x41;&#66;&quot;">x &lt; y &amp;&amp; <![CDATA[a < b & c]]></t>'
    );
    expect(root.attributes.get('a')).toBe('<AB"');
    expect(root.text).toBe('x < y && a < b & c');
  });

  it('skips comments and processing instructions', () => {
    const root = parseXml('<!-- c --><a><!-- <b/> --><?pi x?>text</a><!-- after -->');
    expect(root.children).toEqual([]);
    expect(root.text).toBe('text');
  });

  it('accepts a byte order mark and single quotes', () => {
    expect(parseXml("\uFEFF<a b='c'/>").attributes.get('b')).toBe('c');
  });

  it.each([
    ['<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>', 'document type declaration'],
    ['<a><b></a>', 'does not close'],
    ['<a>', 'is not closed'],
    ['<a/><b/>', 'second root'],
    ['<a>&nbsp;</a>', 'Unknown entity'],
    ['<a>x & y</a>', "bare '&'"],
    ['<p:a/>', 'Undeclared namespace prefix'],
    ['<a b="1" b="2"/>', 'given twice'],
    ['text<a/>', 'Text outside'],
    ['<a>&#x110000;</a>', 'No character'],
    ['<1/>', 'Expected a name'],
    ['<!-- c', 'Unterminated comment'],
    ['<a><![CDATA[x</a>', 'Unterminated CDATA'],
    ['<![CDATA[x]]><a/>', 'CDATA outside'],
    ['<a></a', "Expected '>'"],
    ['</a>', 'does not close'],
    ['<a b/>', "Expected '='"],
    ['<a b=c/>', 'quoted value'],
    ['<a b="<"/>', "A '<' in the value"],
    ['', 'No root element'],
  ])('refuses %s', (xml, message) => {
    expect(() => parseXml(xml)).toThrow(XmlError);
    expect(() => parseXml(xml)).toThrow(message);
  });
});
