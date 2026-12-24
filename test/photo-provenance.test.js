import assert from "node:assert/strict";
import test from "node:test";
import { declaresAiGeneration } from "../server/photo-provenance.js";

const iptc = "http://iptc.org/std/Iptc4xmpExt/2008-02-29/";
const sourceTypes = "http://cv.iptc.org/newscodes/digitalsourcetype/";
const generated = sourceTypes + "trainedAlgorithmicMedia";
const xmp = description => Buffer.from(`<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:p="${iptc}">
    ${description}
  </r:RDF>
</x:xmpmeta>`);

test("reads explicit IPTC declarations for the original asset", () => {
  assert.equal(declaresAiGeneration(xmp(`<r:Description r:about="" p:DigitalSourceType="${generated}"/>`)), true);
  assert.equal(declaresAiGeneration(xmp(`<r:Description><p:DigitalSourceType r:resource="${generated}"/></r:Description>`)), true);
  assert.equal(declaresAiGeneration(xmp(`<r:Description><p:DigitalSourceType>${generated.replace("http:", "https:")}</p:DigitalSourceType></r:Description>`)), true);
});

test("leaves AI edits, CGI, ambiguous metadata and malformed XMP unlabeled", () => {
  for (const type of ["compositeWithTrainedAlgorithmicMedia", "digitalArt", "digitalCapture"]) {
    assert.equal(declaresAiGeneration(xmp(`<r:Description p:DigitalSourceType="${sourceTypes + type}"/>`)), false);
  }
  for (const description of [
    `<r:Description><p:Description>${generated}</p:Description></r:Description>`,
    `<r:Description r:about="other-asset" p:DigitalSourceType="${generated}"/>`,
    `<r:Description><p:Ingredient><r:Description p:DigitalSourceType="${generated}"/></p:Ingredient></r:Description>`,
    `<r:Description xmlns:p="https://unrelated.example/" p:DigitalSourceType="${generated}"/>`,
    `<!-- <r:Description p:DigitalSourceType="${generated}"/> -->`,
    `<r:Description p:DigitalSourceType="${generated}"><p:DigitalSourceType>${sourceTypes}digitalCapture</p:DigitalSourceType></r:Description>`,
  ]) {
    assert.equal(declaresAiGeneration(xmp(description)), false, description);
  }
  assert.equal(declaresAiGeneration(Buffer.from("<invalid>")), false);
  assert.equal(declaresAiGeneration(undefined), false);
});
