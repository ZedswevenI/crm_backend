import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOGO_PATH = path.resolve(__dirname, '../assets/z7i_logo.png');
const SCHOOL_LOGO_PATH = path.resolve(__dirname, '../assets/suguna_pip_logo.jpeg');

const ROMAN_NUMERALS = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const toRoman = (num) => {
  if (num == null || num === '') return '-';
  const n = Number(num);
  return n >= 1 && n <= 12 ? ROMAN_NUMERALS[n] : String(num);
};

const formatDateDMY = (ts) => {
  const d = ts ? new Date(Number(ts)) : new Date();
  if (Number.isNaN(d.getTime())) return '-';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
};

const computeCbseGrade = (pct) => {
  if (pct == null || Number.isNaN(pct)) return '-';
  if (pct >= 91) return 'A1';
  if (pct >= 81) return 'A2';
  if (pct >= 71) return 'B1';
  if (pct >= 61) return 'B2';
  if (pct >= 51) return 'C1';
  if (pct >= 41) return 'C2';
  if (pct >= 33) return 'D';
  return 'E';
};

const gradeColors = (grade) => {
  const g = String(grade || '').trim().toUpperCase();
  if (g === 'A1') return { bg: '#dcfce7', fg: '#15803d' };
  if (g === 'A2') return { bg: '#dbeafe', fg: '#1d4ed8' };
  if (g === 'B1' || g === 'B2') return { bg: '#fef3c7', fg: '#b45309' };
  if (g === 'C1' || g === 'C2') return { bg: '#ffedd5', fg: '#c2410c' };
  if (g === 'D' || g === 'E') return { bg: '#fee2e2', fg: '#b91c1c' };
  return { bg: '#f1f5f9', fg: '#334155' };
};

const SUBJECT_ABBREV = {
  english: 'ENG',
  hindi: 'HIN',
  tamil: 'TAM',
  mathematics: 'MATH',
  maths: 'MATH',
  science: 'SCI',
  'social science': 'SOC',
  telugu: 'TEL',
  kannada: 'KAN',
  malayalam: 'MAL',
  'computer science': 'COMP',
  'physical education': 'PE'
};
const subjectAbbrev = (name) => {
  if (!name) return '-';
  const key = String(name).trim().toLowerCase();
  return SUBJECT_ABBREV[key] || String(name).trim().slice(0, 4).toUpperCase();
};

const formatBarVal = (v) => {
  const rounded = Math.round(v * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
};

const sanitizePart = (val, fallback = 'NA') => {
  const cleaned = String(val || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
};

export const buildPerformanceReportFilename = (studentName, regNo) => {
  const namePart = sanitizePart(studentName, 'Student');
  const regPart = sanitizePart(regNo, 'RegNo');
  return `${namePart}_${regPart}.pdf`;
};

const renderStudentPerformanceReportToDoc = (doc, reportData) => {
  const pageW = doc.page.width;
  const ml = 40;
  const mr = 40;
  const contentW = pageW - ml - mr;

  // Top-right Z7i logo in header (larger, with header line close below)
  const logoW = 165;
  let lineY = 68;
  if (fs.existsSync(LOGO_PATH)) {
    try {
      doc.image(LOGO_PATH, pageW - mr - logoW, 20, { width: logoW });
      lineY = 66;
    } catch {
      lineY = 56;
    }
  }

  doc
    .moveTo(ml, lineY)
    .lineTo(pageW - mr, lineY)
    .lineWidth(1)
    .strokeColor('#333333')
    .stroke();

  // Heading below the header: Academic Performance Report
  let y = lineY + 12;
  doc
    .font('Helvetica-Bold')
    .fontSize(15)
    .fillColor('#111111')
    .text('Academic Performance Report', ml, y, {
      width: contentW,
      align: 'center'
    });

  // Student Details sub-heading on the left side
  y = doc.y + 10;
  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor('#111111')
    .text('Student Details', ml, y, {
      width: contentW,
      align: 'left'
    });

  // Student Details — aligned colons with close values
  y = doc.y + 8;
  const detailRows = [
    ['Name', reportData.studentName || '-'],
    ['Enrollment No', reportData.enrollmentNo || '-'],
    ['Batch Name', reportData.batchName || '-'],
    ['Program', reportData.programName || '-']
  ];

  const labelW = 88;
  const colonX = ml + labelW;
  const valueX = colonX + 10;

  for (const [label, value] of detailRows) {
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#111111').text(label, ml, y, { width: labelW });
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#111111').text(':', colonX, y, { width: 8 });
    doc.font('Helvetica').fontSize(10.5).fillColor('#222222').text(String(value), valueX, y, { width: contentW - (valueX - ml) });
    y += 18;
  }

  // Score Card heading
  y += 14;
  doc
    .font('Helvetica-Bold')
    .fontSize(14)
    .fillColor('#111111')
    .text('Score Card', ml, y, {
      width: contentW,
      align: 'center'
    });

  // Grid: Subject | Your Marks | Out of | Highest | Average
  // Header row and Total row in bold; all data rows in normal weight
  const colWidths = [
    Math.round(contentW * 0.28),
    Math.round(contentW * 0.18),
    Math.round(contentW * 0.18),
    Math.round(contentW * 0.18),
    contentW -
      Math.round(contentW * 0.28) -
      Math.round(contentW * 0.18) -
      Math.round(contentW * 0.18) -
      Math.round(contentW * 0.18)
  ];
  const headers = ['Subject', 'Your Marks', 'Out of', 'Highest', 'Average'];
  const rowH = 26;
  const pageBottom = doc.page.height - doc.page.margins.bottom;

  const drawRow = (cells, rowY, { isHeader = false, isTotal = false } = {}) => {
    let x = ml;
    doc.lineWidth(0.8).strokeColor('#000000');
    const useBold = isHeader || isTotal;
    for (let i = 0; i < cells.length; i++) {
      const w = colWidths[i];
      const textVal = String(cells[i] ?? '');
      const isAbCell = !isHeader && i === 1 && textVal.trim().toUpperCase() === 'AB';
      doc.rect(x, rowY, w, rowH).stroke();
      doc
        .font(useBold || isAbCell ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(10)
        .fillColor(isAbCell ? '#dc2626' : '#000000')
        .text(textVal, x + 6, rowY + 8, {
          width: w - 12,
          align: 'center',
          lineBreak: false,
          ellipsis: true
        });
      x += w;
    }
  };

  const examList =
    Array.isArray(reportData.exams) && reportData.exams.length
      ? reportData.exams
      : [
          {
            examName: reportData.examName || 'Exam Performance',
            rows: Array.isArray(reportData.rows) ? reportData.rows : [],
            total: reportData.total || { yourMarks: 0, outOf: 0, highest: 0, average: 0 }
          }
        ];

  y = doc.y + 10;
  for (const ex of examList) {
    const exRows = Array.isArray(ex.rows) ? ex.rows : [];
    const neededH = 24 + (exRows.length + 2) * rowH + 14;
    if (y + neededH > pageBottom) {
      doc.addPage();
      y = doc.page.margins.top;
    }

    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor('#111111')
      .text(`Exam Name: ${ex.examName || 'Exam Performance'}`, ml, y, {
        width: contentW,
        align: 'left'
      });
    y = doc.y + 8;

    drawRow(headers, y, { isHeader: true });
    y += rowH;

    for (const r of exRows) {
      if (y + rowH > pageBottom) {
        doc.addPage();
        y = doc.page.margins.top;
        drawRow(headers, y, { isHeader: true });
        y += rowH;
      }
      drawRow([r.subject, r.yourMarks, r.outOf, r.highest, r.average], y);
      y += rowH;
    }

    const tot = ex.total || { yourMarks: 0, outOf: 0, highest: 0, average: 0 };
    if (y + rowH > pageBottom) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    drawRow(['Total', tot.yourMarks, tot.outOf, tot.highest, tot.average], y, { isTotal: true });
    y += rowH + 16;
  }

  // Regards footer
  if (y + 56 > pageBottom) {
    doc.addPage();
    y = doc.page.margins.top;
  } else {
    y += 8;
  }
  doc.font('Helvetica').fontSize(10.5).fillColor('#222222').text('Regards,', ml, y);
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#111111').text('Team Z7i', ml, y + 15);
  doc.font('Helvetica').fontSize(10.5).fillColor('#222222').text('Coimbatore', ml, y + 30);
};

const renderSchoolExamPageToDoc = (doc, reportData, ex) => {
  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const ml = 28;
  const mr = 28;
  const contentW = pageW - ml - mr;

  // 1. Navy Header Banner + Gold bottom bar
  const headerH = 82;
  doc.rect(0, 0, pageW, headerH).fill('#0d2553');
  doc.rect(0, headerH, pageW, 4).fill('#f5b82e');

  // Logo white box
  const logoBoxX = ml;
  const logoBoxY = 14;
  const logoBoxSize = 54;
  doc.roundedRect(logoBoxX, logoBoxY, logoBoxSize, logoBoxSize, 5).fill('#ffffff');
  if (fs.existsSync(SCHOOL_LOGO_PATH)) {
    try {
      doc.image(SCHOOL_LOGO_PATH, logoBoxX + 4, logoBoxY + 4, {
        width: logoBoxSize - 8,
        height: logoBoxSize - 8,
        fit: [logoBoxSize - 8, logoBoxSize - 8]
      });
    } catch {}
  }

  const infoX = logoBoxX + logoBoxSize + 12;
  doc.font('Helvetica-Bold').fontSize(15).fillColor('#f5b82e').text('SUGUNA PIP SCHOOL', infoX, 15, { lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#ffffff').text('(A CBSE Affiliated Senior Secondary School)', infoX, 34, { lineBreak: false });
  doc.font('Helvetica').fontSize(7.8).fillColor('#cbd5e1').text('Nehru Nagar, Kalapatty Road, Coimbatore – 641014', infoX, 47, { lineBreak: false });
  doc.font('Helvetica').fontSize(7.8).fillColor('#cbd5e1').text('+91 75026 89000  |  www.sugunapips.in', infoX, 58, { lineBreak: false });

  // Right header: pill + exam name + session
  const rightW = 195;
  const rightX = pageW - mr - rightW;
  const pillW = 140;
  const pillX = pageW - mr - pillW;
  doc.roundedRect(pillX, 16, pillW, 17, 8.5).lineWidth(0.9).strokeColor('#f5b82e').stroke();
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#f5b82e').text('SCHOLASTIC PERFORMANCE', pillX, 21, { width: pillW, align: 'center', lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(12.5).fillColor('#f5b82e').text(ex.examName || 'School Exam', rightX, 40, { width: rightW, align: 'right', lineBreak: false, ellipsis: true });
  if (reportData.academicYear) {
    doc.font('Helvetica').fontSize(8.5).fillColor('#e2e8f0').text(`Academic Session ${reportData.academicYear}`, rightX, 57, { width: rightW, align: 'right', lineBreak: false });
  }

  // 2. Top Cards: Student Info Card + Overall Percentage Card
  let y = headerH + 18;
  const cardGap = 12;
  const overallW = 175;
  const stuCardW = contentW - overallW - cardGap;
  const topCardH = 74;

  doc.roundedRect(ml, y, stuCardW, topCardH, 6).fillAndStroke('#f8fafc', '#e2e8f0');
  const col2X = ml + Math.round(stuCardW * 0.54);
  const c1W = Math.round(stuCardW * 0.50);
  const c2W = stuCardW - Math.round(stuCardW * 0.54) - 10;

  const reportDateStr = formatDateDMY(ex.examDate);
  const classSection = `${toRoman(reportData.classNo)}${reportData.section ? ' – ' + reportData.section : ''}`;

  doc.font('Helvetica-Bold').fontSize(7).fillColor('#64748b').text('NAME OF THE STUDENT', ml + 14, y + 11, { width: c1W, lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f172a').text(reportData.studentName || '-', ml + 14, y + 21, { width: c1W, lineBreak: false, ellipsis: true });

  doc.font('Helvetica-Bold').fontSize(7).fillColor('#64748b').text('STUDENT ID NO.', col2X, y + 11, { width: c2W, lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f172a').text(reportData.enrollmentNo || '-', col2X, y + 21, { width: c2W, lineBreak: false, ellipsis: true });

  doc.font('Helvetica-Bold').fontSize(7).fillColor('#64748b').text('CLASS & SECTION', ml + 14, y + 41, { width: c1W, lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f172a').text(classSection, ml + 14, y + 51, { width: c1W, lineBreak: false, ellipsis: true });

  doc.font('Helvetica-Bold').fontSize(7).fillColor('#64748b').text('REPORT DATE', col2X, y + 41, { width: c2W, lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0f172a').text(reportDateStr, col2X, y + 51, { width: c2W, lineBreak: false, ellipsis: true });

  const exRows = Array.isArray(ex.rows) ? ex.rows : [];
  const tot = ex.total || { yourMarks: 0, outOf: 0, highest: 0, average: 0 };
  const overallPctNum =
    ex.percentage != null
      ? Number(ex.percentage)
      : Number(tot.outOf) > 0
      ? (Number(tot.yourMarks) / Number(tot.outOf)) * 100
      : null;
  const overallPctStr = overallPctNum != null ? `${overallPctNum.toFixed(1)}%` : '-';
  const overallGrade = computeCbseGrade(overallPctNum);

  const ovX = ml + stuCardW + cardGap;
  doc.roundedRect(ovX, y, overallW, topCardH, 6).fill('#0d2553');
  doc.font('Helvetica-Bold').fontSize(7).fillColor('#cbd5e1').text('OVERALL PERCENTAGE', ovX, y + 12, { width: overallW, align: 'center', lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(20).fillColor('#f5b82e').text(overallPctStr, ovX, y + 24, { width: overallW, align: 'center', lineBreak: false });
  doc.font('Helvetica').fontSize(7.8).fillColor('#e2e8f0').text(`Total: ${tot.yourMarks ?? '-'} / ${tot.outOf ?? '-'}  •  Grade: ${overallGrade}`, ovX, y + 51, { width: overallW, align: 'center', lineBreak: false });

  // 3. Subject-wise Marks Breakdown
  y += topCardH + 16;
  doc.rect(ml, y, 3, 12).fill('#f5b82e');
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0d2553').text('SUBJECT-WISE MARKS BREAKDOWN', ml + 8, y + 1, { lineBreak: false });
  y += 18;

  const colWs = [
    Math.round(contentW * 0.30),
    Math.round(contentW * 0.16),
    Math.round(contentW * 0.20),
    Math.round(contentW * 0.19),
    contentW - Math.round(contentW * 0.30) - Math.round(contentW * 0.16) - Math.round(contentW * 0.20) - Math.round(contentW * 0.19)
  ];
  const tblHeaders = ['SUBJECTS', 'MAX MARK', (ex.examName || 'MARKS').toUpperCase(), 'PERCENTAGE (%)', 'GRADE'];
  const rowH = 23;
  const totalTblH = (exRows.length + 2) * rowH;

  // Table header
  doc.rect(ml, y, contentW, rowH).fill('#0d2553');
  let cx = ml;
  for (let i = 0; i < tblHeaders.length; i++) {
    doc.font('Helvetica-Bold').fontSize(7.8).fillColor('#ffffff').text(tblHeaders[i], cx + 8, y + 7, {
      width: colWs[i] - 16,
      align: i === 0 ? 'left' : 'center',
      lineBreak: false,
      ellipsis: true
    });
    cx += colWs[i];
  }
  y += rowH;

  for (const r of exRows) {
    const isAb = String(r.yourMarks ?? '').trim().toUpperCase() === 'AB';
    const maxM = Number(r.outOf || 0);
    const obtM = isAb ? null : Number(r.yourMarks ?? 0);
    const pctVal = maxM > 0 && obtM != null ? Math.round((obtM / maxM) * 100) : null;
    const grade = (r.grade || '').trim() || computeCbseGrade(pctVal);
    const gc = gradeColors(grade);

    doc.rect(ml, y, contentW, rowH).fill('#ffffff');
    doc.moveTo(ml, y + rowH).lineTo(ml + contentW, y + rowH).lineWidth(0.5).strokeColor('#f1f5f9').stroke();

    cx = ml;
    doc.font('Helvetica').fontSize(9).fillColor('#1e293b').text(String(r.subject || '-'), cx + 8, y + 7, { width: colWs[0] - 16, align: 'left', lineBreak: false, ellipsis: true });
    cx += colWs[0];
    doc.font('Helvetica').fontSize(9).fillColor('#1e293b').text(String(r.outOf ?? '-'), cx + 6, y + 7, { width: colWs[1] - 12, align: 'center', lineBreak: false });
    cx += colWs[1];
    doc.font(isAb ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(isAb ? '#dc2626' : '#1e293b').text(String(r.yourMarks ?? '-'), cx + 6, y + 7, { width: colWs[2] - 12, align: 'center', lineBreak: false });
    cx += colWs[2];
    doc.font('Helvetica').fontSize(9).fillColor('#1e293b').text(pctVal != null ? String(pctVal) : '-', cx + 6, y + 7, { width: colWs[3] - 12, align: 'center', lineBreak: false });
    cx += colWs[3];

    const pillBW = 28;
    const pillBX = cx + (colWs[4] - pillBW) / 2;
    doc.roundedRect(pillBX, y + 4.5, pillBW, 14, 7).fill(gc.bg);
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(gc.fg).text(grade, pillBX, y + 7.5, { width: pillBW, align: 'center', lineBreak: false });
    y += rowH;
  }

  // Overall Total row
  const ovGc = gradeColors(overallGrade);
  doc.rect(ml, y, contentW, rowH).fill('#f8fafc');
  doc.moveTo(ml, y).lineTo(ml + contentW, y).lineWidth(0.7).strokeColor('#e2e8f0').stroke();
  cx = ml;
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f172a').text('Overall Total / Percentage', cx + 8, y + 7, { width: colWs[0] - 16, align: 'left', lineBreak: false });
  cx += colWs[0];
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f172a').text(String(tot.outOf ?? '-'), cx + 6, y + 7, { width: colWs[1] - 12, align: 'center', lineBreak: false });
  cx += colWs[1];
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f172a').text(String(tot.yourMarks ?? '-'), cx + 6, y + 7, { width: colWs[2] - 12, align: 'center', lineBreak: false });
  cx += colWs[2];
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#0f172a').text(overallPctStr, cx + 6, y + 7, { width: colWs[3] - 12, align: 'center', lineBreak: false });
  cx += colWs[3];
  const ovPillX = cx + (colWs[4] - 28) / 2;
  doc.roundedRect(ovPillX, y + 4.5, 28, 14, 7).fill(ovGc.bg);
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(ovGc.fg).text(overallGrade, ovPillX, y + 7.5, { width: 28, align: 'center', lineBreak: false });

  // Outer border around table
  doc.roundedRect(ml, y - (exRows.length + 1) * rowH, contentW, totalTblH, 6).lineWidth(0.8).strokeColor('#e2e8f0').stroke();
  y += rowH + 16;

  // 4. Performance Comparison Bar Chart
  doc.rect(ml, y, 3, 12).fill('#f5b82e');
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0d2553').text('PERFORMANCE COMPARISON (MARKS %)', ml + 8, y + 1, { lineBreak: false });

  // Legend on right
  const legItems = [
    { label: 'Student Score', color: '#0d2553', x: ml + contentW - 228 },
    { label: 'Highest Score', color: '#f5b82e', x: ml + contentW - 148 },
    { label: 'Average Score', color: '#64748b', x: ml + contentW - 68 }
  ];
  for (const li of legItems) {
    doc.rect(li.x, y + 2, 8, 8).fill(li.color);
    doc.font('Helvetica').fontSize(7.5).fillColor('#334155').text(li.label, li.x + 11, y + 2.5, { lineBreak: false });
  }
  y += 18;

  const chartCardH = 165;
  doc.roundedRect(ml, y, contentW, chartCardH, 6).fillAndStroke('#ffffff', '#e2e8f0');

  const plotLeft = ml + 38;
  const plotRight = ml + contentW - 14;
  const plotW = plotRight - plotLeft;
  const plotTop = y + 18;
  const plotBottom = y + chartCardH - 24;
  const plotH = plotBottom - plotTop;

  // Y gridlines 0..100
  for (const tick of [0, 20, 40, 60, 80, 100]) {
    const gy = plotBottom - (tick / 100) * plotH;
    doc.moveTo(plotLeft, gy).lineTo(plotRight, gy).lineWidth(0.5).strokeColor(tick === 0 ? '#cbd5e1' : '#e2e8f0').stroke();
    doc.font('Helvetica').fontSize(7).fillColor('#64748b').text(String(tick), ml + 12, gy - 3, { width: 22, align: 'right', lineBreak: false });
  }

  // Bars
  if (exRows.length > 0) {
    const groupW = plotW / exRows.length;
    const barW = Math.min(13, Math.max(6, (groupW - 18) / 3));
    const barGap = 2.5;
    for (let i = 0; i < exRows.length; i++) {
      const r = exRows[i];
      const maxM = Number(r.outOf || 0);
      const isAb = String(r.yourMarks ?? '').trim().toUpperCase() === 'AB';
      const sPct = maxM > 0 && !isAb ? Math.max(0, Math.min(100, (Number(r.yourMarks ?? 0) / maxM) * 100)) : 0;
      const hPct = maxM > 0 && r.highest != null ? Math.max(0, Math.min(100, (Number(r.highest) / maxM) * 100)) : null;
      const aPct = maxM > 0 && r.average != null ? Math.max(0, Math.min(100, (Number(r.average) / maxM) * 100)) : null;

      const vals = [
        { pct: sPct, color: '#0d2553' },
        ...(hPct != null ? [{ pct: hPct, color: '#f5b82e' }] : []),
        ...(aPct != null ? [{ pct: aPct, color: '#64748b' }] : [])
      ];
      const totalBarsW = vals.length * barW + (vals.length - 1) * barGap;
      let bx = plotLeft + i * groupW + (groupW - totalBarsW) / 2;

      for (const b of vals) {
        const bh = (b.pct / 100) * plotH;
        const by = plotBottom - bh;
        if (bh > 0) {
          doc.rect(bx, by, barW, bh).fill(b.color);
        }
        doc.font('Helvetica-Bold').fontSize(6).fillColor('#1e293b').text(formatBarVal(b.pct), bx - 3, by - 9, {
          width: barW + 6,
          align: 'center',
          lineBreak: false
        });
        bx += barW + barGap;
      }

      doc.font('Helvetica-Bold').fontSize(7.2).fillColor('#334155').text(subjectAbbrev(r.subject), plotLeft + i * groupW, plotBottom + 6, {
        width: groupW,
        align: 'center',
        lineBreak: false
      });
    }
  }
  y += chartCardH + 16;

  // 5. Descriptive Indicators (Scholastic)
  doc.rect(ml, y, 3, 12).fill('#f5b82e');
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#0d2553').text('DESCRIPTIVE INDICATORS (SCHOLASTIC)', ml + 8, y + 1, { lineBreak: false });
  y += 18;

  const bands = [
    ['91–100', 'A1'],
    ['81–90', 'A2'],
    ['71–80', 'B1'],
    ['61–70', 'B2'],
    ['51–60', 'C1'],
    ['41–50', 'C2'],
    ['33–40', 'D'],
    ['0–32', 'E']
  ];
  const labelColW = 78;
  const bandColW = (contentW - labelColW) / bands.length;
  const indRowH = 20;

  doc.rect(ml, y, contentW, indRowH).fill('#0d2553');
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#ffffff').text('Mark Range', ml + 8, y + 6, { width: labelColW - 10, lineBreak: false });
  bands.forEach(([range], idx) => {
    const bx = ml + labelColW + idx * bandColW;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#ffffff').text(range, bx, y + 6, { width: bandColW, align: 'center', lineBreak: false });
  });

  doc.rect(ml, y + indRowH, contentW, indRowH).fill('#ffffff');
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#334155').text('Grade', ml + 8, y + indRowH + 6, { width: labelColW - 10, lineBreak: false });
  bands.forEach(([, g], idx) => {
    const bx = ml + labelColW + idx * bandColW;
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#0f172a').text(g, bx, y + indRowH + 6, { width: bandColW, align: 'center', lineBreak: false });
  });
  doc.roundedRect(ml, y, contentW, indRowH * 2, 5).lineWidth(0.8).strokeColor('#e2e8f0').stroke();

  // 6. Footer (Issued on only, no signature lines — keep well above bottom margin so PDFKit never auto-paginates)
  const footerY = Math.min(pageH - 66, doc.page.height - (doc.page.margins?.bottom || 40) - 28);
  doc.moveTo(ml, footerY).lineTo(ml + contentW, footerY).lineWidth(0.6).strokeColor('#e2e8f0').stroke();
  doc.font('Helvetica').fontSize(7.5).fillColor('#64748b').text(`Issued on: ${reportDateStr}`, ml, footerY + 6, { width: contentW, align: 'right', lineBreak: false });
  doc.font('Helvetica').fontSize(7.5).fillColor('#64748b').text('Suguna PIP School • Coimbatore', ml, footerY + 16, { width: contentW, align: 'right', lineBreak: false });
};

const renderSchoolPerformanceReportToDoc = (doc, reportData) => {
  const examList =
    Array.isArray(reportData.exams) && reportData.exams.length
      ? reportData.exams
      : [
          {
            examName: reportData.examName || 'School Exam',
            rows: Array.isArray(reportData.rows) ? reportData.rows : [],
            total: reportData.total || { yourMarks: 0, outOf: 0, highest: 0, average: 0 }
          }
        ];

  examList.forEach((ex, idx) => {
    if (idx > 0) doc.addPage();
    renderSchoolExamPageToDoc(doc, reportData, ex);
  });
};

export const generatePerformanceReportPdfBuffer = (reportData) =>
  new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      if (String(reportData?.reportType || '').toLowerCase() === 'school') {
        renderSchoolPerformanceReportToDoc(doc, reportData);
      } else {
        renderStudentPerformanceReportToDoc(doc, reportData);
      }
      doc.end();
    } catch (err) {
      reject(err);
    }
  });

export const generateBatchPerformanceReportPdfBuffer = (reportDataList = []) =>
  new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      reportDataList.forEach((reportData, idx) => {
        if (idx > 0) doc.addPage();
        if (String(reportData?.reportType || '').toLowerCase() === 'school') {
          renderSchoolPerformanceReportToDoc(doc, reportData);
        } else {
          renderStudentPerformanceReportToDoc(doc, reportData);
        }
      });
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
