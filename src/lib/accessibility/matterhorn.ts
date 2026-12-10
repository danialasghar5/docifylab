/**
 * The Matterhorn Protocol 1.1 (PDF Association, 2021): the 31 checkpoints of PDF/UA-1
 * (ISO 14289-1) and their failure conditions, each marked machine-checkable ('machine'), needing
 * human judgement ('human'), or with no test of its own ('none'). Used by the checker's PDF/UA view
 * to group results by checkpoint and to list, honestly, the conditions this tool does not test.
 *
 * The wording follows the protocol's condition tables, with the longest conditions shortened; the
 * PDF Association's document is the normative text. The protocol's introduction speaks of 136
 * failure conditions; its tables list 137, because version 1.1 added 13-008.
 */

export type ConditionKind = 'machine' | 'human' | 'none';

export interface Checkpoint {
  /** Two digits, e.g. "13". */
  id: string;
  name: string;
}

export interface Condition {
  /** e.g. "13-004". */
  id: string;
  kind: ConditionKind;
  /** The failure condition: what is wrong when this condition is met. */
  text: string;
}

export const CHECKPOINTS: readonly Checkpoint[] = [
  { id: '01', name: 'Real content tagged' },
  { id: '02', name: 'Role mapping' },
  { id: '03', name: 'Flickering' },
  { id: '04', name: 'Color and contrast' },
  { id: '05', name: 'Sound' },
  { id: '06', name: 'Metadata' },
  { id: '07', name: 'Dictionary' },
  { id: '08', name: 'OCR validation' },
  { id: '09', name: 'Appropriate tags' },
  { id: '10', name: 'Character mappings' },
  { id: '11', name: 'Declared natural language' },
  { id: '12', name: 'Stretchable characters' },
  { id: '13', name: 'Graphics' },
  { id: '14', name: 'Headings' },
  { id: '15', name: 'Tables' },
  { id: '16', name: 'Lists' },
  { id: '17', name: 'Mathematical expressions' },
  { id: '18', name: 'Page headers and footers' },
  { id: '19', name: 'Notes and references' },
  { id: '20', name: 'Optional content' },
  { id: '21', name: 'Embedded files' },
  { id: '22', name: 'Article threads' },
  { id: '23', name: 'Digital signatures' },
  { id: '24', name: 'Non-interactive forms' },
  { id: '25', name: 'XFA' },
  { id: '26', name: 'Security' },
  { id: '27', name: 'Navigation' },
  { id: '28', name: 'Annotations' },
  { id: '29', name: 'Actions' },
  { id: '30', name: 'XObjects' },
  { id: '31', name: 'Fonts' },
];

const M = 'machine';
const H = 'human';
const rows: [string, ConditionKind, string][] = [
  ['01-001', H, 'Artifact is tagged as real content.'],
  ['01-002', H, 'Real content is marked as artifact.'],
  ['01-003', M, 'Content marked as Artifact is present inside tagged content.'],
  ['01-004', M, 'Tagged content is present inside content marked as Artifact.'],
  ['01-005', M, 'Content is neither marked as Artifact nor tagged as real content.'],
  [
    '01-006',
    H,
    'The structure type and attributes of a structure element are not semantically appropriate for the content.',
  ],
  ['01-007', M, 'Suspects entry has a value of true.'],
  ['02-001', M, "One or more non-standard tag's mapping does not terminate with a standard type."],
  ['02-002', H, 'The mapping of one or more non-standard types is semantically inappropriate.'],
  ['02-003', M, 'A circular mapping exists.'],
  ['02-004', M, 'One or more standard types are remapped.'],
  ['03-001', H, 'One or more actions lead to flickering.'],
  ['03-002', H, 'One or more multimedia objects contain flickering content.'],
  ['03-003', H, 'One or more JavaScript actions lead to flickering.'],
  [
    '04-001',
    H,
    'Information is conveyed by contrast, color, format or layout, but the content is not tagged to reflect that meaning.',
  ],
  ['05-001', H, 'Media annotation present, but audio content not available in another form.'],
  ['05-002', H, 'Audio annotation present, but content not available in another form.'],
  [
    '05-003',
    H,
    'JavaScript uses the beep function but does not provide another means of notification.',
  ],
  ['06-001', M, 'Document does not contain an XMP metadata stream.'],
  [
    '06-002',
    M,
    'The XMP metadata stream in the Catalog dictionary does not include the PDF/UA identifier.',
  ],
  ['06-003', M, 'XMP metadata stream does not contain dc:title.'],
  ['06-004', H, 'dc:title does not clearly identify the document.'],
  [
    '07-001',
    M,
    'ViewerPreferences dictionary of the Catalog dictionary does not contain a DisplayDocTitle entry.',
  ],
  [
    '07-002',
    M,
    'ViewerPreferences dictionary of the Catalog dictionary contains a DisplayDocTitle entry with a value of false.',
  ],
  ['08-001', H, 'OCR-generated text contains significant errors.'],
  ['08-002', H, 'OCR-generated text is not tagged.'],
  ['09-001', H, 'Tags are not in logical reading order.'],
  [
    '09-002',
    H,
    'Structure elements are nested in a semantically inappropriate manner (for example, a table inside a heading).',
  ],
  [
    '09-003',
    H,
    'The structure type (after role mapping) of a structure element is not semantically appropriate.',
  ],
  [
    '09-004',
    M,
    'A table-related structure element is used in a way that does not conform to the syntax defined in ISO 32000-1, Table 337.',
  ],
  [
    '09-005',
    M,
    'A list-related structure element is used in a way that does not conform to Table 336 in ISO 32000-1.',
  ],
  [
    '09-006',
    M,
    'A TOC-related structure element is used in a way that does not conform to Table 333 in ISO 32000-1.',
  ],
  [
    '09-007',
    M,
    'A Ruby-related structure element is used in a way that does not conform to Table 338 in ISO 32000-1.',
  ],
  [
    '09-008',
    M,
    'A Warichu-related structure element is used in a way that does not conform to Table 338 in ISO 32000-1.',
  ],
  ['10-001', M, 'Character code cannot be mapped to Unicode.'],
  ['11-001', M, 'Natural language for text in page content cannot be determined.'],
  [
    '11-002',
    M,
    'Natural language for text in Alt, ActualText and E attributes cannot be determined.',
  ],
  ['11-003', M, 'Natural language in the Outline entries cannot be determined.'],
  ['11-004', M, 'Natural language in the Contents entry for annotations cannot be determined.'],
  ['11-005', M, 'Natural language in the TU entry for form fields cannot be determined.'],
  ['11-006', M, 'Natural language for document metadata cannot be determined.'],
  ['11-007', H, 'Natural language is not appropriate.'],
  ['12-001', H, 'Stretched characters are not represented appropriately.'],
  [
    '13-001',
    H,
    'Graphics objects other than text objects and artifacts are not tagged with a Figure tag.',
  ],
  [
    '13-002',
    H,
    "A link with a meaningful background does not include alternative text describing both the link and the graphic's purpose.",
  ],
  ['13-003', H, 'A caption is not tagged with a Caption tag.'],
  ['13-004', M, 'Figure tag alternative or replacement text missing.'],
  ['13-005', H, 'ActualText used for a Figure for which alternative text is more appropriate.'],
  [
    '13-006',
    H,
    'Graphics objects that have meaning only within a group of graphics objects are tagged on their own.',
  ],
  ['13-007', H, 'A more accessible representation is not used.'],
  [
    '13-008',
    H,
    'ActualText not present when a Figure is intended to be consumed primarily as text.',
  ],
  ['14-001', H, 'Headings are not tagged.'],
  ['14-002', M, 'Does use numbered headings, but the first heading tag is not H1.'],
  [
    '14-003',
    M,
    'Numbered heading levels in descending sequence are skipped (for example, H3 follows directly after H1).',
  ],
  [
    '14-004',
    H,
    'Numbered heading tags do not use Arabic numerals and are not role mapped to heading types that do.',
  ],
  [
    '14-005',
    H,
    'Content representing a 7th level (or higher) heading does not use an H7 (or higher) tag.',
  ],
  ['14-006', M, 'A node contains more than one H tag.'],
  ['14-007', M, 'Document uses both H and H# tags.'],
  ['15-001', H, 'A row has a header cell, but that header cell is not tagged as a header.'],
  ['15-002', H, 'A column has a header cell, but that header cell is not tagged as a header.'],
  [
    '15-003',
    M,
    'In a table not organized with Headers attributes and IDs, a TH cell does not contain a Scope attribute.',
  ],
  [
    '15-004',
    H,
    'Content is tagged as a table for information that is not organized in rows and columns.',
  ],
  ['15-005', H, "A given cell's header cannot be unambiguously determined."],
  [
    '16-001',
    H,
    'List is an ordered list, but no value for the ListNumbering attribute is present.',
  ],
  [
    '16-002',
    H,
    'List is an ordered list, but the ListNumbering value is not Decimal, UpperRoman, LowerRoman, UpperAlpha or LowerAlpha.',
  ],
  ['16-003', H, 'Content is a list but is not tagged as a list.'],
  ['17-001', H, 'Content is a mathematical expression but is not tagged with a Formula tag.'],
  ['17-002', M, 'Formula tag is missing an Alt attribute.'],
  ['17-003', M, 'Unicode mapping requirements are not met.'],
  ['18-001', H, 'Headers and footers are not marked as pagination artifacts.'],
  ['18-002', H, 'Header or footer artifacts are not classified as Header or Footer subtypes.'],
  ['19-001', H, 'Footnotes or endnotes are not tagged as Note.'],
  ['19-002', H, 'References are not tagged as Reference.'],
  ['19-003', M, 'ID entry of the Note tag is not present.'],
  ['19-004', M, 'ID entry of the Note tag is non-unique.'],
  [
    '20-001',
    M,
    'Name entry is missing or empty in an optional content configuration dictionary in the Configs array.',
  ],
  [
    '20-002',
    M,
    'Name entry is missing or empty in the default optional content configuration dictionary (D).',
  ],
  ['20-003', M, 'An AS entry appears in an optional content configuration dictionary.'],
  [
    '21-001',
    M,
    'The file specification dictionary for an embedded file does not contain F and UF entries.',
  ],
  ['22-001', H, 'Article threads do not reflect logical reading order.'],
  [
    '23-001',
    'none',
    'No test specific to digital signatures; the provisions for form fields apply.',
  ],
  ['24-001', H, 'Non-interactive forms are not tagged with the PrintFields attribute.'],
  ['25-001', M, "File contains the dynamicRender element with value 'required'."],
  [
    '26-001',
    M,
    'The file is encrypted but does not contain a P entry in its encryption dictionary.',
  ],
  [
    '26-002',
    M,
    'The file is encrypted and does contain a P entry, but the 10th bit position of the P entry is false.',
  ],
  ['27-001', 'none', 'No tests specific to navigation; use appropriate semantics.'],
  ['28-001', H, 'An annotation is not in correct reading order.'],
  [
    '28-002',
    M,
    'An annotation, other than of subtype Widget, Link and PrinterMark, is not a direct child of an Annot structure element.',
  ],
  [
    '28-003',
    H,
    'An annotation is used for visual formatting but is not tagged according to its semantic function.',
  ],
  [
    '28-004',
    M,
    'An annotation, other than of subtype Widget, has neither a Contents entry nor an Alt entry on its structure element.',
  ],
  [
    '28-005',
    M,
    'A form field has neither a TU entry nor an Alt entry on the enclosing structure element.',
  ],
  ['28-006', M, 'An annotation with a subtype undefined in ISO 32000 does not meet 7.18.1.'],
  ['28-007', M, 'An annotation of subtype TrapNet exists.'],
  ['28-008', M, 'A page containing an annotation does not contain a Tabs entry.'],
  ['28-009', M, 'A page containing an annotation has a Tabs entry with a value other than S.'],
  ['28-010', M, 'A widget annotation is not nested within a Form tag.'],
  ['28-011', M, 'A link annotation is not nested within a Link tag.'],
  [
    '28-012',
    M,
    'A link annotation does not include an alternate description in its Contents entry.',
  ],
  [
    '28-013',
    H,
    'An IsMap entry is present with a value of true, but the functionality is not provided in some other way.',
  ],
  ['28-014', M, 'CT entry is missing from the media clip data dictionary.'],
  ['28-015', M, 'Alt entry is missing from the media clip data dictionary.'],
  ['28-016', M, 'File attachment annotations do not conform to 7.11.'],
  ['28-017', M, 'A PrinterMark annotation is included in the logical structure.'],
  ['28-018', M, 'The appearance stream of a PrinterMark annotation is not marked as Artifact.'],
  ['29-001', H, 'A script requires specific timing for individual keystrokes.'],
  ['30-001', M, 'A reference XObject is present.'],
  ['30-002', M, 'Form XObject contains MCIDs and is referenced more than once.'],
  [
    '31-001',
    M,
    'A Type 0 font with a non-Identity encoding has different Registry values in the CIDFont and CMap CIDSystemInfo dictionaries.',
  ],
  [
    '31-002',
    M,
    'A Type 0 font with a non-Identity encoding has different Ordering values in the CIDFont and CMap CIDSystemInfo dictionaries.',
  ],
  [
    '31-003',
    M,
    'A Type 0 font with a non-Identity encoding has a CIDFont Supplement that is less than the CMap Supplement.',
  ],
  [
    '31-004',
    M,
    'A Type 2 CID font contains neither a stream nor the name Identity as the value of the CIDToGIDMap entry.',
  ],
  ['31-005', M, 'A Type 2 CID font does not contain a CIDToGIDMap entry.'],
  [
    '31-006',
    M,
    'A CMap is neither a predefined CMap listed in ISO 32000-1 Table 118 nor embedded.',
  ],
  [
    '31-007',
    M,
    'The WMode entry in a CMap dictionary is not identical to the WMode value in the CMap stream.',
  ],
  ['31-008', M, 'A CMap references another CMap which is not listed in ISO 32000-1, Table 118.'],
  [
    '31-009',
    M,
    'For a font used by text intended to be rendered, the font program is not embedded.',
  ],
  [
    '31-010',
    H,
    'A font program is embedded that is not legally embeddable for unlimited, universal rendering.',
  ],
  [
    '31-011',
    M,
    'For a font used by text, the font program is embedded but does not contain glyphs for all the glyphs referenced for rendering.',
  ],
  [
    '31-012',
    M,
    'An embedded Type 1 font has a CharSet string, but a glyph present in the font program is not listed in it.',
  ],
  [
    '31-013',
    M,
    'An embedded Type 1 font has a CharSet string, but a glyph listed in it is not present in the font program.',
  ],
  [
    '31-014',
    M,
    'An embedded CID font has a CIDSet stream, but a glyph present in the font program is not listed in it.',
  ],
  [
    '31-015',
    M,
    'An embedded CID font has a CIDSet stream, but a glyph listed in it is not present in the font program.',
  ],
  [
    '31-016',
    M,
    'For one or more glyphs, the width in the font dictionary and in the embedded font program differ by more than 1/1000 unit.',
  ],
  [
    '31-017',
    M,
    'A non-symbolic TrueType font is used for rendering, but the embedded font program has no non-symbolic cmap entry.',
  ],
  [
    '31-018',
    M,
    'A non-symbolic TrueType font is used for rendering, but a rendered glyph cannot be looked up through its cmap entries.',
  ],
  [
    '31-019',
    M,
    'The font dictionary for a non-symbolic TrueType font does not contain an Encoding entry.',
  ],
  [
    '31-020',
    M,
    'The font dictionary for a non-symbolic TrueType font has an Encoding dictionary without a BaseEncoding entry.',
  ],
  [
    '31-021',
    M,
    'The Encoding or BaseEncoding of a non-symbolic TrueType font is neither MacRomanEncoding nor WinAnsiEncoding.',
  ],
  [
    '31-022',
    M,
    'The Differences array of a non-symbolic TrueType font contains glyph names not listed in the Adobe Glyph List.',
  ],
  [
    '31-023',
    M,
    'A non-symbolic TrueType font has a Differences array, but the embedded font program has no (3,1) Microsoft Unicode cmap.',
  ],
  [
    '31-024',
    M,
    'The Encoding entry is present in the font dictionary for a symbolic TrueType font.',
  ],
  ['31-025', M, 'The embedded font program for a symbolic TrueType font contains no cmap.'],
  [
    '31-026',
    M,
    'The embedded font program for a symbolic TrueType font has more than one cmap subtable, but none is the (3,0) Microsoft Symbol subtable.',
  ],
  [
    '31-027',
    M,
    'A font dictionary has no ToUnicode entry and none of the other permitted ways of mapping its characters to Unicode applies.',
  ],
  ['31-028', M, 'One or more Unicode values specified in the ToUnicode CMap are zero (0).'],
  [
    '31-029',
    M,
    'One or more Unicode values specified in the ToUnicode CMap are equal to either U+FEFF or U+FFFE.',
  ],
  [
    '31-030',
    M,
    'One or more characters used in text showing operators reference the .notdef glyph.',
  ],
];

export const CONDITIONS: readonly Condition[] = rows.map(([id, kind, text]) => ({
  id,
  kind,
  text,
}));

export const CONDITION_BY_ID = new Map(CONDITIONS.map((c) => [c.id, c]));

/** The checkpoint a condition belongs to: "13-004" → "13". */
export const checkpointOf = (conditionId: string): string => conditionId.slice(0, 2);

/** Conditions of one checkpoint, in protocol order. */
export function conditionsOf(checkpoint: string): Condition[] {
  return CONDITIONS.filter((c) => checkpointOf(c.id) === checkpoint);
}

/** "machine-checkable", "human review", "no test in the protocol". */
export const KIND_LABEL: Record<ConditionKind, string> = {
  machine: 'machine-checkable',
  human: 'human review',
  none: 'no test in the protocol',
};
