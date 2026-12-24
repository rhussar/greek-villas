import { SaxesParser } from "saxes";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XMP = "adobe:ns:meta/";
const IPTC_EXT = "http://iptc.org/std/Iptc4xmpExt/2008-02-29/";
const GENERATED = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";
const MAX_XMP_BYTES = 256 * 1024;

function named(node, uri, local) {
  return node?.uri === uri && node.local === local;
}

export function declaresAiGeneration(xmp) {
  if (!xmp?.length || xmp.length > MAX_XMP_BYTES) return false;
  const parser = new SaxesParser({ xmlns: true });
  const elements = [];
  const statements = new Set();
  const record = text => {
    const value = text?.trim().replace(/^https:\/\//, "http://");
    if (value) statements.add(value);
  };
  const readText = text => {
    const current = elements.at(-1);
    if (current?.sourceType) current.text += text;
  };

  parser.on("doctype", () => { throw new Error("XMP must not contain a document type."); });
  parser.on("opentag", tag => {
    const parent = elements.at(-1);
    const attributes = Object.values(tag.attributes);
    const about = attributes.find(attribute => named(attribute, RDF, "about"));
    const wrapper = elements[0]?.tag;
    const rootDescription = elements.length === 1
      || (elements.length === 2 && wrapper?.uri === XMP && ["xmpmeta", "xapmeta"].includes(wrapper.local));
    // Only the asset's own RDF description counts. An ingredient can have a different source type.
    const description = rootDescription && named(parent?.tag, RDF, "RDF")
      && named(tag, RDF, "Description") && !about?.value.trim();
    const sourceType = parent?.description && named(tag, IPTC_EXT, "DigitalSourceType");
    if (description) record(attributes.find(attribute => named(attribute, IPTC_EXT, "DigitalSourceType"))?.value);
    if (sourceType) record(attributes.find(attribute => named(attribute, RDF, "resource"))?.value);
    elements.push({ tag, description, sourceType, text: "" });
  });
  parser.on("text", readText);
  parser.on("cdata", readText);
  parser.on("closetag", () => {
    const element = elements.pop();
    if (element.sourceType) record(element.text);
  });

  try {
    parser.write(new TextDecoder("utf-8", { fatal: true }).decode(xmp)).close();
    return statements.size === 1 && statements.has(GENERATED);
  } catch {
    return false;
  }
}
