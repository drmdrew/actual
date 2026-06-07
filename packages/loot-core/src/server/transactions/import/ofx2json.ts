// @ts-strict-ignore
import { parseStringPromise } from 'xml2js';

import { dayFromDate } from '#shared/months';

type OFXTransaction = {
  amount: string;
  fitId: string;
  name: string;
  date: string;
  memo: string;
  type: string;
};

type OFXParseResult = {
  headers: Record<string, unknown>;
  transactions: OFXTransaction[];
};

function sgml2Xml(sgml) {
  return sgml
    .replace(/&/g, '&#038;') // Replace ampersands
    .replace(/&amp;/g, '&#038;')
    .replace(/>\s+</g, '><') // remove whitespace inbetween tag close/open
    .replace(/\s+</g, '<') // remove whitespace before a close tag
    .replace(/>\s+/g, '>') // remove whitespace after a close tag
    .replace(/\.(?=[^<>]*>)/g, '') // Remove dots in tag names
    .replace(/<(\w+?)>([^<]+)/g, '<$1>$2</<added>$1>') // Add a new end-tags for the ofx elements
    .replace(/<\/<added>(\w+?)>(<\/\1>)?/g, '</$1>'); // Remove duplicate end-tags
}

// Some banks export statement wrappers (STMTTRNRS/CCSTMTTRNRS) whose open
// and close tags don't agree with each other or with the type of statement
// (STMTRS/CCSTMTRS) they actually contain, e.g. <STMTTRNRS> ... <CCSTMTRS>
// ... </CCSTMTRS> ... </CCSTMTTRNRS>. That mismatch makes both the XML and
// SGML->XML parsers below fail with "Unexpected close tag", so normalize
// each wrapper's open/close tags to match the statement type found inside it
// before attempting to parse. STMTTRNRS/CCSTMTTRNRS are never nested within
// each other, so the next wrapper close tag always belongs to the current one.
function fixMismatchedStatementWrapperTags(content) {
  const openTagRe = /<(STMTTRNRS|CCSTMTTRNRS)>/g;
  const closeTagRe = /<\/(?:STMTTRNRS|CCSTMTTRNRS)>/;

  let result = '';
  let cursor = 0;
  let match;

  while ((match = openTagRe.exec(content))) {
    const openName = match[1];
    const bodyStart = match.index + match[0].length;

    const closeMatch = closeTagRe.exec(content.slice(bodyStart));
    if (!closeMatch) break;

    const bodyEnd = bodyStart + closeMatch.index;
    const closeEnd = bodyEnd + closeMatch[0].length;
    const body = content.slice(bodyStart, bodyEnd);

    const correctName = /<CCSTMTRS>/.test(body)
      ? 'CCSTMTTRNRS'
      : /<STMTRS>/.test(body)
        ? 'STMTTRNRS'
        : openName;

    if (correctName !== openName) {
      result += content.slice(cursor, match.index);
      result += `<${correctName}>${body}</${correctName}>`;
      cursor = closeEnd;
    }

    openTagRe.lastIndex = closeEnd;
  }

  return result + content.slice(cursor);
}

export function html2Plain(value) {
  return value
    ?.replace(/&lt;/g, '<') // lessthan
    .replace(/&gt;/g, '>') // greaterthan
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/(&amp;|&#038;)/g, '&'); // ampersands
}

async function parseXml(content) {
  return await parseStringPromise(content, {
    explicitArray: false,
    trim: true,
  });
}

function getStmtTrn(data) {
  const ofx = data?.['OFX'];
  // Some banks export combined files containing more than one message set
  // (e.g. chequing/savings accounts alongside credit cards), so collect
  // transactions from every message set that's present rather than just one.
  return [...getBankStmtTrn(ofx), ...getCcStmtTrn(ofx), ...getInvStmtTrn(ofx)];
}

function getBankStmtTrn(ofx) {
  // Somes values could be an array or a single object.
  // xml2js serializes single item to an object and multiple to an array.
  const msg = ofx?.['BANKMSGSRSV1'];
  const stmtTrnRs = getAsArray(msg?.['STMTTRNRS']);
  const result = stmtTrnRs.flatMap(s => {
    const stmtRs = s?.['STMTRS'];
    const tranList = stmtRs?.['BANKTRANLIST'];
    const stmtTrn = tranList?.['STMTTRN'];
    return getAsArray(stmtTrn);
  });
  return result;
}

function getCcStmtTrn(ofx) {
  // Some values could be an array or a single object.
  // xml2js serializes single item to an object and multiple to an array.
  const msg = ofx?.['CREDITCARDMSGSRSV1'];
  const stmtTrnRs = getAsArray(msg?.['CCSTMTTRNRS']);
  const result = stmtTrnRs.flatMap(s => {
    const stmtRs = s?.['CCSTMTRS'];
    const tranList = stmtRs?.['BANKTRANLIST'];
    const stmtTrn = tranList?.['STMTTRN'];
    return getAsArray(stmtTrn);
  });
  return result;
}

function getInvStmtTrn(ofx) {
  // Somes values could be an array or a single object.
  // xml2js serializes single item to an object and multiple to an array.
  const msg = ofx?.['INVSTMTMSGSRSV1'];
  const stmtTrnRs = getAsArray(msg?.['INVSTMTTRNRS']);
  const result = stmtTrnRs.flatMap(s => {
    const stmtRs = s?.['INVSTMTRS'];
    const tranList = stmtRs?.['INVTRANLIST'];
    const stmtTrn = tranList?.['INVBANKTRAN']?.flatMap(t => t?.['STMTTRN']);
    return getAsArray(stmtTrn);
  });
  return result;
}

function getAsArray(value) {
  return Array.isArray(value) ? value : value === undefined ? [] : [value];
}

function mapOfxTransaction(stmtTrn): OFXTransaction {
  // YYYYMMDDHHMMSS format. We just need the date.
  const dtPosted = stmtTrn['DTPOSTED'];
  const transactionDate = dtPosted
    ? new Date(
        Number(dtPosted.substring(0, 4)), // year
        Number(dtPosted.substring(4, 6)) - 1, // month (zero-based index)
        Number(dtPosted.substring(6, 8)), // date
      )
    : null;

  return {
    amount: stmtTrn['TRNAMT'],
    type: stmtTrn['TRNTYPE'],
    fitId: stmtTrn['FITID'],
    date: dayFromDate(transactionDate),
    name: html2Plain(stmtTrn['NAME']),
    memo: html2Plain(stmtTrn['MEMO']),
  };
}

export async function ofx2json(ofx: string): Promise<OFXParseResult> {
  // firstly, split into the header attributes and the footer sgml
  const contents = ofx.split(/<OFX\s?>/, 2);

  // firstly, parse the headers
  const headerString = contents[0].split(/\r?\n/);
  const headers = {};
  headerString.forEach(attrs => {
    if (attrs) {
      const headAttr = attrs.split(/:/, 2);
      headers[headAttr[0]] = headAttr[1];
    }
  });

  // make the SGML and the XML
  const content = fixMismatchedStatementWrapperTags(`<OFX>${contents[1]}`);

  // Parse the XML/SGML portion of the file into an object
  // Try as XML first, and if that fails do the SGML->XML mangling
  let dataParsed = null;
  try {
    dataParsed = await parseXml(content);
  } catch {
    const sanitized = sgml2Xml(content);
    dataParsed = await parseXml(sanitized);
  }

  return {
    headers,
    transactions: getStmtTrn(dataParsed).map(mapOfxTransaction),
  };
}
