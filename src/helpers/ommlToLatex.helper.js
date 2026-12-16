import AdmZip from 'adm-zip';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const UNICODE_TO_LATEX = {
  'α': '\\alpha ', 'β': '\\beta ', 'γ': '\\gamma ', 'δ': '\\delta ', 'ε': '\\varepsilon ',
  'ζ': '\\zeta ', 'η': '\\eta ', 'θ': '\\theta ', 'ι': '\\iota ', 'κ': '\\kappa ',
  'λ': '\\lambda ', 'μ': '\\mu ', 'ν': '\\nu ', 'ξ': '\\xi ', 'π': '\\pi ',
  'ρ': '\\rho ', 'σ': '\\sigma ', 'τ': '\\tau ', 'υ': '\\upsilon ', 'φ': '\\varphi ',
  'χ': '\\chi ', 'ψ': '\\psi ', 'ω': '\\omega ',
  'Γ': '\\Gamma ', 'Δ': '\\Delta ', 'Θ': '\\Theta ', 'Λ': '\\Lambda ', 'Ξ': '\\Xi ',
  'Π': '\\Pi ', 'Σ': '\\Sigma ', 'Φ': '\\Phi ', 'Ψ': '\\Psi ', 'Ω': '\\Omega ',
  '±': '\\pm ', '∓': '\\mp ', '×': '\\times ', '÷': '\\div ', '·': '\\cdot ',
  '≤': '\\leq ', '≥': '\\geq ', '≠': '\\neq ', '≈': '\\approx ', '≡': '\\equiv ',
  '∝': '\\propto ', '∞': '\\infty ', '∂': '\\partial ', '∇': '\\nabla ',
  '∑': '\\sum ', '∏': '\\prod ', '∫': '\\int ', '∮': '\\oint ', '√': '\\sqrt ',
  '→': '\\rightarrow ', '←': '\\leftarrow ', '↔': '\\leftrightarrow ',
  '⇒': '\\Rightarrow ', '⇐': '\\Leftarrow ', '⇔': '\\Leftrightarrow ',
  '⇌': '\\rightleftharpoons ', '↑': '\\uparrow ', '↓': '\\downarrow ',
  '∈': '\\in ', '∉': '\\notin ', '⊂': '\\subset ', '⊆': '\\subseteq ',
  '∪': '\\cup ', '∩': '\\cap ', '∅': '\\emptyset ', '∀': '\\forall ', '∃': '\\exists ',
  '∠': '\\angle ', '⊥': '\\perp ', '∥': '\\parallel ', '≅': '\\cong ', '∼': '\\sim ',
  '°': '^\\circ ', 'Å': '\\mathring{A}',
};

function decodeXmlEntities(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function mapMathText(txt) {
  let out = '';
  for (const ch of decodeXmlEntities(txt)) {
    out += UNICODE_TO_LATEX[ch] || ch;
  }
  return out;
}

/**
 * Lightweight balanced-tag XML AST parser for <m:oMath> subtrees.
 */
function parseXmlFragment(xml) {
  const root = { tag: '#root', attrs: '', children: [] };
  const stack = [root];
  const tokenRe = /<(\/?)([\w:.-]+)([^>]*?)(\/?)>/g;
  let lastIdx = 0;
  let m;

  while ((m = tokenRe.exec(xml)) !== null) {
    if (m.index > lastIdx) {
      const text = xml.slice(lastIdx, m.index);
      if (text) stack[stack.length - 1].children.push({ tag: '#text', text });
    }
    lastIdx = tokenRe.lastIndex;

    const isClose = m[1] === '/';
    const tag = m[2];
    const attrs = m[3] || '';
    const isSelf = m[4] === '/';

    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
    } else {
      const node = { tag, attrs, children: [] };
      stack[stack.length - 1].children.push(node);
      if (!isSelf) stack.push(node);
    }
  }
  if (lastIdx < xml.length) {
    stack[stack.length - 1].children.push({ tag: '#text', text: xml.slice(lastIdx) });
  }
  return root;
}

function findChild(node, tagName) {
  return (node?.children || []).find((c) => c.tag === tagName) || null;
}

function getAttrVal(node, defaultVal = '') {
  if (!node?.attrs) return defaultVal;
  const m = node.attrs.match(/m:val="([^"]*)"|val="([^"]*)"/);
  return m ? (m[1] ?? m[2] ?? defaultVal) : defaultVal;
}

function convertNode(node) {
  if (!node) return '';
  if (node.tag === '#text') return '';
  if (node.tag === 'm:t') {
    const raw = (node.children || []).map((c) => c.text || '').join('');
    return mapMathText(raw);
  }
  if (node.tag === 'm:r') {
    const isNormalText = /m:sty\s+m:val="p"/.test(JSON.stringify(node));
    const inner = (node.children || []).map(convertNode).join('');
    return isNormalText && inner.trim() ? `\\text{${inner}}` : inner;
  }

  switch (node.tag) {
    case 'm:f': {
      const num = convertNode(findChild(node, 'm:num'));
      const den = convertNode(findChild(node, 'm:den'));
      return `\\frac{${num}}{${den}}`;
    }
    case 'm:rad': {
      const deg = convertNode(findChild(node, 'm:deg')).trim();
      const base = convertNode(findChild(node, 'm:e'));
      return deg ? `\\sqrt[${deg}]{${base}}` : `\\sqrt{${base}}`;
    }
    case 'm:sSup': {
      const base = convertNode(findChild(node, 'm:e'));
      const sup = convertNode(findChild(node, 'm:sup'));
      return `{${base}}^{${sup}}`;
    }
    case 'm:sSub': {
      const base = convertNode(findChild(node, 'm:e'));
      const sub = convertNode(findChild(node, 'm:sub'));
      return `{${base}}_{${sub}}`;
    }
    case 'm:sSubSup': {
      const base = convertNode(findChild(node, 'm:e'));
      const sub = convertNode(findChild(node, 'm:sub'));
      const sup = convertNode(findChild(node, 'm:sup'));
      return `{${base}}_{${sub}}^{${sup}}`;
    }
    case 'm:sPre': {
      const base = convertNode(findChild(node, 'm:e'));
      const sub = convertNode(findChild(node, 'm:sub'));
      const sup = convertNode(findChild(node, 'm:sup'));
      return `{}_{${sub}}^{${sup}}${base}`;
    }
    case 'm:nary': {
      const pr = findChild(node, 'm:naryPr');
      const chr = getAttrVal(findChild(pr, 'm:chr'), '∫');
      const opMap = { '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '∮': '\\oint', '⋃': '\\bigcup', '⋂': '\\bigcap' };
      const op = opMap[chr] || mapMathText(chr) || '\\int';
      const sub = convertNode(findChild(node, 'm:sub')).trim();
      const sup = convertNode(findChild(node, 'm:sup')).trim();
      const base = convertNode(findChild(node, 'm:e'));
      return `${op}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${base}`;
    }
    case 'm:d': {
      const pr = findChild(node, 'm:dPr');
      const beg = getAttrVal(findChild(pr, 'm:begChr'), '(');
      const end = getAttrVal(findChild(pr, 'm:endChr'), ')');
      const l = beg === '{' ? '\\{' : beg || '.';
      const r = end === '}' ? '\\}' : end || '.';
      const parts = (node.children || []).filter((c) => c.tag === 'm:e').map(convertNode);
      return `\\left${l} ${parts.join(', ')} \\right${r}`;
    }
    case 'm:acc': {
      const pr = findChild(node, 'm:accPr');
      const chr = decodeXmlEntities(getAttrVal(findChild(pr, 'm:chr'), '^'));
      const base = convertNode(findChild(node, 'm:e'));
      if (chr === '\u20D7' || chr === '→') return `\\vec{${base}}`;
      if (chr === '\u0302' || chr === '^') return `\\hat{${base}}`;
      if (chr === '\u0304' || chr === '¯') return `\\overline{${base}}`;
      if (chr === '\u0307' || chr === '˙') return `\\dot{${base}}`;
      if (chr === '\u0303' || chr === '~') return `\\tilde{${base}}`;
      return `\\hat{${base}}`;
    }
    case 'm:bar': {
      const pr = findChild(node, 'm:barPr');
      const pos = getAttrVal(findChild(pr, 'm:pos'), 'top');
      const base = convertNode(findChild(node, 'm:e'));
      return pos === 'bot' ? `\\underline{${base}}` : `\\overline{${base}}`;
    }
    case 'm:limLow': {
      const base = convertNode(findChild(node, 'm:e'));
      const lim = convertNode(findChild(node, 'm:lim'));
      if (base.includes('→') || base.includes('\\rightarrow')) return `\\xrightarrow[${lim}]{}`;
      return `${base}_{${lim}}`;
    }
    case 'm:limUpp': {
      const base = convertNode(findChild(node, 'm:e'));
      const lim = convertNode(findChild(node, 'm:lim'));
      if (base.includes('→') || base.includes('\\rightarrow')) return `\\xrightarrow{${lim}}`;
      return `${base}^{${lim}}`;
    }
    case 'm:func': {
      const fn = convertNode(findChild(node, 'm:fName')).trim();
      const base = convertNode(findChild(node, 'm:e'));
      return `${fn} ${base}`;
    }
    case 'm:m': {
      const rows = (node.children || []).filter((c) => c.tag === 'm:mr').map((mr) =>
        (mr.children || []).filter((c) => c.tag === 'm:e').map(convertNode).join(' & ')
      );
      return `\\begin{pmatrix} ${rows.join(' \\\\ ')} \\end{pmatrix}`;
    }
    case 'm:eqArr': {
      const lines = (node.children || []).filter((c) => c.tag === 'm:e').map(convertNode);
      return lines.join(' \\\\ ');
    }
    case 'm:oMathPr':
    case 'm:rPr':
    case 'm:fPr':
    case 'm:radPr':
    case 'm:dPr':
    case 'm:naryPr':
    case 'm:accPr':
    case 'm:barPr':
    case 'm:ctrlPr':
      return '';
    default:
      return (node.children || []).map(convertNode).join('');
  }
}

export function ommlXmlToLatex(ommlXml) {
  const ast = parseXmlFragment(ommlXml);
  return convertNode(ast).replace(/\s+/g, ' ').trim();
}

/**
 * Replaces <m:oMathPara> and <m:oMath> in word/document.xml with [[EDP_MATH:b64]] markers
 * so mammoth preserves Word equations instead of dropping them.
 */
export function preprocessDocxOmml(buffer) {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry('word/document.xml');
  if (!entry) return buffer;

  let xml = entry.getData().toString('utf8');
  if (!xml.includes('<m:oMath')) return buffer;

  const replaceBlock = (xmlStr, tagName) => {
    const re = new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?<\\/${tagName}>`, 'g');
    return xmlStr.replace(re, (match) => {
      const latex = ommlXmlToLatex(match);
      if (!latex) return '';
      const b64 = Buffer.from(latex, 'utf8').toString('base64');
      return `<w:r><w:t>[[EDP_MATH:${b64}]]</w:t></w:r>`;
    });
  };

  xml = replaceBlock(xml, 'm:oMathPara');
  xml = replaceBlock(xml, 'm:oMath');

  // Preserve Word tab characters (<w:tab/>) as [[EDP_TAB]]
  xml = xml.replace(/<w:tab\b[^>]*\/>/g, '<w:t>[[EDP_TAB]]</w:t>');

  // Preserve exact Word image dimensions (<w:drawing> wp:extent and <w:pict> v:shape)
  const cssUnitToPx = (valStr) => {
    const m = String(valStr || '').trim().match(/^([\d.]+)\s*(pt|in|cm|mm|px)?$/i);
    if (!m) return 0;
    const num = parseFloat(m[1]);
    const unit = (m[2] || 'pt').toLowerCase();
    if (unit === 'pt') return Math.round(num * 1.3333);
    if (unit === 'in') return Math.round(num * 96);
    if (unit === 'cm') return Math.round(num * 37.795);
    if (unit === 'mm') return Math.round(num * 3.7795);
    return Math.round(num);
  };

  xml = xml.replace(/<w:drawing\b[^>]*>[\s\S]*?<\/w:drawing>/g, (drawXml) => {
    const ext = drawXml.match(/<wp:extent\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
    if (!ext) return drawXml;
    const w = Math.max(10, Math.round(Number(ext[1]) / 9525));
    const h = Math.max(10, Math.round(Number(ext[2]) / 9525));
    return `${drawXml}<w:t>[[EDP_IMG_SIZE:${w}:${h}]]</w:t>`;
  });

  xml = xml.replace(/<w:pict\b[^>]*>[\s\S]*?<\/w:pict>/g, (pictXml) => {
    const st = pictXml.match(/<v:shape\b[^>]*style="([^"]*)"/i);
    if (!st) return pictXml;
    const wM = st[1].match(/(?:^|;)\s*width\s*:\s*([^;]+)/i);
    const hM = st[1].match(/(?:^|;)\s*height\s*:\s*([^;]+)/i);
    const w = wM ? cssUnitToPx(wM[1]) : 0;
    const h = hM ? cssUnitToPx(hM[1]) : 0;
    if (!w || !h) return pictXml;
    return `${pictXml}<w:t>[[EDP_IMG_SIZE:${w}:${h}]]</w:t>`;
  });

  // Preserve paragraph alignment (<w:jc w:val="center|right|both"/>) and left indentation
  xml = xml.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, (pXml) => {
    const jcMatch = pXml.match(/<w:jc\b[^>]*w:val="(center|right|both)"[^>]*\/?>/);
    const indMatch = pXml.match(/<w:ind\b[^>]*w:left="(\d+)"/);
    const align = jcMatch ? (jcMatch[1] === 'both' ? 'justify' : jcMatch[1]) : '';
    const mlPx = indMatch ? Math.round((Number(indMatch[1]) / 20) * 1.3333) : 0;
    if (!align && mlPx < 8) return pXml;
    const marker = `[[EDP_PSTYLE:${align}:${mlPx}]]`;
    if (pXml.includes('</w:pPr>')) {
      return pXml.replace('</w:pPr>', `</w:pPr><w:r><w:t>${marker}</w:t></w:r>`);
    }
    return pXml.replace(/^(<w:p\b[^>]*>)/, `$1<w:r><w:t>${marker}</w:t></w:r>`);
  });

  zip.updateFile('word/document.xml', Buffer.from(xml, 'utf8'));
  return zip.toBuffer();
}

export function hydrateEdpMathMarkers(html) {
  let out = String(html || '');

  // Restore paragraph alignment & indentation markers
  out = out.replace(
    /<(p|h[1-6]|li)([^>]*)>(\s*(?:<[^>]+>)*)\[\[EDP_PSTYLE:([^:\]]*):(\d+)\]\]/gi,
    (_m, tag, attrs, innerTags, align, mlPx) => {
      const styles = [];
      if (align) styles.push(`text-align:${align}`);
      if (Number(mlPx) >= 8) styles.push(`margin-left:${mlPx}px`);
      const styleStr = styles.join('; ');
      if (!styleStr) return `<${tag}${attrs}>${innerTags}`;
      if (/style="/i.test(attrs)) {
        const updatedAttrs = attrs.replace(/style="([^"]*)"/i, `style="$1; ${styleStr};"`);
        return `<${tag}${updatedAttrs}>${innerTags}`;
      }
      return `<${tag}${attrs} style="${styleStr};">${innerTags}`;
    }
  );
  out = out.replace(/\[\[EDP_PSTYLE:[^\]]*\]\]/g, '');

  // Apply exact Word image dimensions to preceding <img>
  out = out.replace(/(<img\b[^>]*?)\s*>(\s*(?:<\/[^>]+>\s*)*)\[\[EDP_IMG_SIZE:(\d+):(\d+)\]\]/gi, (_m, imgTag, between, w, h) => {
    const cleanImg = imgTag.replace(/\s*style="[^"]*"/i, '');
    return `${cleanImg} style="width:${w}px; height:${h}px; vertical-align:middle;">${between}`;
  });
  out = out.replace(/\[\[EDP_IMG_SIZE:\d+:\d+\]\]/g, '');

  // Restore Word tabs
  out = out.replace(/\[\[EDP_TAB\]\]/g, '\t');

  // Ensure imported tables keep clean Word-like borders and layout
  out = out.replace(/<table>/gi, '<table class="edp-table" style="width:100%; border-collapse:collapse; margin:8px 0;">');
  out = out.replace(/<(td|th)>/gi, '<$1 style="border:1px solid #cbd5e1; padding:6px 8px; vertical-align:top;">');

  // Restore OMML math equations
  out = out.replace(/\[\[EDP_MATH:([A-Za-z0-9+/=]+)\]\]/g, (_m, b64) => {
    try {
      const latex = Buffer.from(b64, 'base64').toString('utf8');
      const escaped = latex.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<span class="edp-math-inline" contenteditable="false" data-latex="${escaped}" style="display:inline-block; padding:0 3px;">${escaped}</span>`;
    } catch {
      return '';
    }
  });

  return out;
}

/**
 * Batch-converts data:image/x-wmf and data:image/x-emf base64 images to PNG
 * using Windows System.Drawing so browsers can render Word/MathType/ChemDraw vector images.
 */
export async function convertWmfEmfImagesToPng(html) {
  const str = String(html || '');
  const re = /data:image\/x-(wmf|emf);base64,([A-Za-z0-9+/=]+)/gi;
  const matches = [];
  let m;
  while ((m = re.exec(str)) !== null) {
    matches.push({ full: m[0], ext: m[1].toLowerCase(), b64: m[2] });
  }
  if (!matches.length) return str;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edp_wmf_'));
  try {
    const uniqueMap = new Map();
    let idx = 0;
    for (const item of matches) {
      if (!uniqueMap.has(item.full)) {
        const inPath = path.join(tmpDir, `img_${idx}.${item.ext}`);
        const outPath = path.join(tmpDir, `img_${idx}.png`);
        fs.writeFileSync(inPath, Buffer.from(item.b64, 'base64'));
        uniqueMap.set(item.full, { inPath, outPath });
        idx += 1;
      }
    }

    const psScript = [
      'Add-Type -AssemblyName System.Drawing',
      `Get-ChildItem -Path '${tmpDir.replace(/'/g, "''")}' -Include *.wmf,*.emf -Recurse | ForEach-Object {`,
      '  try {',
      '    $img = [System.Drawing.Image]::FromFile($_.FullName)',
      '    $out = [IO.Path]::ChangeExtension($_.FullName, ".png")',
      '    $img.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)',
      '    $img.Dispose()',
      '  } catch {}',
      '}',
    ].join('; ');

    await execFileAsync('powershell', ['-NoProfile', '-Command', psScript], { timeout: 60000 });

    let result = str;
    for (const [fullUri, paths] of uniqueMap.entries()) {
      if (fs.existsSync(paths.outPath)) {
        const pngB64 = fs.readFileSync(paths.outPath).toString('base64');
        result = result.split(fullUri).join(`data:image/png;base64,${pngB64}`);
      }
    }
    return result;
  } catch {
    return str;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}
