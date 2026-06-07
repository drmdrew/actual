import { html2Plain, ofx2json } from './ofx2json';

const HEADER = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

`;

const SONRS = `<SIGNONMSGSRSV1>
<SONRS>
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<DTSERVER>20230101120000
<LANGUAGE>ENG
</SONRS>
</SIGNONMSGSRSV1>`;

describe('ofx2json', () => {
  test('combines transactions from bank and credit card message sets', async () => {
    const ofx = `${HEADER}<OFX>
${SONRS}
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>1
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<STMTRS>
<CURDEF>USD
<BANKACCTFROM>
<BANKID>123
<ACCTID>456
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20230101120000
<DTEND>20230131120000
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20230115120000
<TRNAMT>100.00
<FITID>bank-1
<NAME>Bank Transaction
</STMTTRN>
</BANKTRANLIST>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
<CREDITCARDMSGSRSV1>
<CCSTMTTRNRS>
<TRNUID>2
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<CCSTMTRS>
<CURDEF>USD
<CCACCTFROM>
<ACCTID>789
</CCACCTFROM>
<BANKTRANLIST>
<DTSTART>20230101120000
<DTEND>20230131120000
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20230120120000
<TRNAMT>-50.00
<FITID>cc-1
<NAME>Credit Card Transaction
</STMTTRN>
</BANKTRANLIST>
</CCSTMTRS>
</CCSTMTTRNRS>
</CREDITCARDMSGSRSV1>
</OFX>
`;

    const { transactions } = await ofx2json(ofx);

    expect(transactions.map(t => t.name)).toEqual([
      'Bank Transaction',
      'Credit Card Transaction',
    ]);
  });

  test('repairs statement wrappers whose open/close tags disagree with their contents', async () => {
    // Some banks export a statement wrapped in a <STMTTRNRS> that's closed
    // with </CCSTMTTRNRS> (or vice versa) around a <CCSTMTRS>/<STMTRS>. Left
    // as-is this mismatch makes both the XML and SGML->XML parsers fail with
    // "Unexpected close tag".
    const ofx = `${HEADER}<OFX>
${SONRS}
<CREDITCARDMSGSRSV1>
<STMTTRNRS>
<TRNUID>1
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<CCSTMTRS>
<CURDEF>USD
<CCACCTFROM>
<ACCTID>789
</CCACCTFROM>
<BANKTRANLIST>
<DTSTART>20230101120000
<DTEND>20230131120000
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20230120120000
<TRNAMT>-50.00
<FITID>cc-1
<NAME>Mismatched Wrapper Transaction
</STMTTRN>
</BANKTRANLIST>
</CCSTMTRS>
</CCSTMTTRNRS>
</CREDITCARDMSGSRSV1>
</OFX>
`;

    const { transactions } = await ofx2json(ofx);

    expect(transactions.map(t => t.name)).toEqual([
      'Mismatched Wrapper Transaction',
    ]);
  });
});

describe('html2Plain', () => {
  test('regular text works', async () => {
    expect(html2Plain('Hello, world!')).toBe('Hello, world!');
    expect(html2Plain('Hello, <b>world</b>!')).toBe('Hello, <b>world</b>!');
  });

  test('brackets are unescaped', async () => {
    expect(html2Plain('Hello, &lt;world&gt;!')).toBe('Hello, <world>!');
  });
  test('apostrophes are unescaped', async () => {
    expect(html2Plain('Hello, &#39;world&#39;!')).toBe("Hello, 'world'!");
  });
  test('quotes are unescaped', async () => {
    expect(html2Plain('Hello, &quot;world&quot;!')).toBe('Hello, "world"!');
  });
  test('ampersands are unescaped', async () => {
    expect(html2Plain('Hello, &amp;world&amp;!')).toBe('Hello, &world&!');
    expect(html2Plain('Hello, &#038;world&#038;!')).toBe('Hello, &world&!');
  });
  test('no double unescaping with other entities', async () => {
    expect(html2Plain('Hello, &amp;#038;world&amp;#038;!')).toBe(
      'Hello, &#038;world&#038;!',
    );
    expect(html2Plain('Hello, &#038;amp;world&#038;amp;!')).toBe(
      'Hello, &amp;world&amp;!',
    );
    expect(html2Plain('Hello, &amp;quot;world&amp;quot;!')).toBe(
      'Hello, &quot;world&quot;!',
    );
  });
});
