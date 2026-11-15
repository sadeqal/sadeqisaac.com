// ==========================================================================
// CV PDF — vector PDF built in the browser with jsPDF (no backend).
// Real selectable text, embedded fonts, clickable links, zoomable.
// ==========================================================================
(() => {
    'use strict';

    const BASE = new URL('../', document.currentScript.src).href;

    // Page geometry (mm)
    const PW = 210, PH = 297;
    const SIDE_W = 69.3;
    const SIDE_PAD = 9;
    const TOP = 14;
    const BOTTOM = PH - 12;
    const MAIN_X = SIDE_W + 9;
    const MAIN_W = PW - MAIN_X - 11;

    const C = {
        side: '#0b0f14', cyan: '#4cc9f0', amber: '#ffb020', white: '#ffffff',
        dim: '#93a3b5', soft: '#c3cdd7', faint: '#5f7086', rule: '#27313c',
        ink: '#0b0f14', head: '#23303d', body: '#3d4b5a', teal: '#0d7a9b', note: '#6b7683'
    };

    const FONTS = [
        ['Inter-Regular.ttf', 'Inter', 'normal'],
        ['Inter-Italic.ttf', 'Inter', 'italic'],
        ['Inter-SemiBold.ttf', 'Inter', 'bold'],
        ['Inter-Bold.ttf', 'InterB', 'normal'],
        ['JetBrainsMono-Medium.ttf', 'JBM', 'normal'],
        ['JetBrainsMono-Bold.ttf', 'JBM', 'bold'],
        ['SpaceGrotesk-Bold.ttf', 'SG', 'normal']
    ];
    const ICONS = ['web', 'email', 'linkedin', 'scholar', 'orcid', 'github', 'uni'];

    const pt = (v) => v * 0.3528; // pt -> mm
    const BLH = 1.42; // body line-height factor
    const BGAP = 0.8; // gap between bullets (mm)
    let fontCache = null;
    let imageCache = null;

    function toBase64(buf) {
        const bytes = new Uint8Array(buf);
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }

    async function loadFonts() {
        if (!fontCache) {
            fontCache = Promise.all(FONTS.map(async ([file, fam, style]) => {
                const res = await fetch(BASE + 'fonts/pdf/' + file);
                if (!res.ok) throw new Error('Font not found: ' + file);
                return { file, fam, style, data: toBase64(await res.arrayBuffer()) };
            }));
        }
        return fontCache;
    }

    function loadImage(url) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Image not found: ' + url));
            img.src = url;
        });
    }

    // Icons are downsized once; the photo is cropped to a circle on the sidebar colour.
    async function loadImages() {
        if (!imageCache) {
            imageCache = (async () => {
                const out = { icons: {} };
                await Promise.all(ICONS.map(async (n) => {
                    const img = await loadImage(`${BASE}images/cv/icon-${n}.png`);
                    const cv = document.createElement('canvas');
                    cv.width = cv.height = 128;
                    cv.getContext('2d').drawImage(img, 0, 0, 128, 128);
                    out.icons[n] = cv.toDataURL('image/png');
                }));
                const p = await loadImage(BASE + 'images/cv/photo.png');
                const size = 640, side = Math.min(p.width, p.height);
                const cv = document.createElement('canvas');
                cv.width = cv.height = size;
                const g = cv.getContext('2d');
                g.fillStyle = C.side;
                g.fillRect(0, 0, size, size);
                g.beginPath();
                g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
                g.clip();
                g.imageSmoothingQuality = 'high';
                g.drawImage(p, (p.width - side) / 2, (p.height - side) / 2, side, side, 0, 0, size, size);
                out.photo = cv.toDataURL('image/jpeg', 0.92);
                return out;
            })();
        }
        return imageCache;
    }

    // ----- Inline markup: <strong>/<b> bold, <i>/<em> italic ---------------------------------
    function parseWords(src) {
        const words = [];
        let bold = false, ital = false, gap = false;
        const re = /<\/?(strong|b|i|em)>|[^<]+/g;
        let m;
        while ((m = re.exec(src))) {
            const tok = m[0];
            if (tok[0] === '<') {
                const close = tok[1] === '/';
                const tag = tok.replace(/[<\/>]/g, '');
                if (tag === 'strong' || tag === 'b') bold = !close; else ital = !close;
                continue;
            }
            for (const part of tok.split(/(\s+)/)) {
                if (!part) continue;
                if (/^\s+$/.test(part)) { gap = true; continue; }
                words.push({ w: part, bold, ital, gap: gap && words.length > 0 });
                gap = false;
            }
        }
        return words;
    }

    function build(doc, d, imgs) {
        const gen = { page: 1 };
        const cols = { side: { page: 1, y: TOP }, main: { page: 1, y: TOP } };

        const drawBg = () => {
            doc.setFillColor(C.side);
            doc.rect(0, 0, SIDE_W, PH, 'F');
        };
        drawBg();

        function at(col, h) {
            if (col.y + h > (col === cols.side ? BOTTOM - 5 : BOTTOM)) {
                col.page += 1;
                col.y = TOP;
            }
            while (doc.getNumberOfPages() < col.page) { doc.addPage(); drawBg(); }
            doc.setPage(col.page);
        }

        const font = (fam, style, size, color) => {
            doc.setFont(fam, style);
            doc.setFontSize(size);
            doc.setTextColor(color);
        };

        // Baseline of text vertically centred in a line box
        const base = (y, lh, sizePt) => y + lh / 2 + pt(sizePt) * 0.36;

        // Wrap plain text with the current font
        const wrap = (text, w) => doc.splitTextToSize(text, w);

        // Lay out rich text into lines of positioned words
        function layoutRich(text, size, w, fam) {
            doc.setFontSize(size);
            const words = parseWords(text);
            doc.setFont(fam, 'normal');
            const space = doc.getTextWidth(' ');
            const lines = [[]];
            let x = 0;
            for (const word of words) {
                doc.setFont(fam, word.bold ? 'bold' : word.ital ? 'italic' : 'normal');
                const ww = doc.getTextWidth(word.w);
                const gap = word.gap ? space : 0;
                let line = lines[lines.length - 1];
                if (line.length && x + gap + ww > w) {
                    line = []; lines.push(line); x = 0;
                } else if (line.length) x += gap;
                line.push({ ...word, x, ww });
                x += ww;
            }
            return lines;
        }

        function drawRich(col, text, x, w, size, lhK, color, boldColor, fam = 'Inter', gapAfter = 0, keepNext = 0) {
            const lh = pt(size) * lhK;
            const lines = layoutRich(text, size, w, fam);
            at(col, lines.length * lh + keepNext);
            for (const line of lines) {
                const by = base(col.y, lh, size);
                for (const word of line) {
                    doc.setFont(fam, word.bold ? 'bold' : word.ital ? 'italic' : 'normal');
                    doc.setFontSize(size);
                    doc.setTextColor(word.bold ? boldColor : color);
                    doc.text(word.w, x + word.x, by);
                }
                col.y += lh;
            }
            col.y += gapAfter;
        }

        // ---------------------------------------------------------------- SIDEBAR
        const S = cols.side;
        const sx = SIDE_PAD, sw = SIDE_W - SIDE_PAD * 2, scx = SIDE_W / 2;

        // Photo with cyan ring
        const pd = 31;
        at(S, pd);
        doc.addImage(imgs.photo, 'JPEG', scx - pd / 2, S.y, pd, pd, undefined, 'FAST');
        doc.setDrawColor(C.cyan);
        doc.setLineWidth(0.6);
        doc.circle(scx, S.y + pd / 2, pd / 2, 'S');
        S.y += pd + 5;

        // Name / role / status
        font('SG', 'normal', 17, C.white);
        for (const l of wrap(d.name, sw)) {
            at(S, 7.4);
            doc.text(l, scx, base(S.y, 7.4, 17), { align: 'center' });
            S.y += 7.4;
        }
        S.y += 1.2;
        font('JBM', 'normal', 6.8, C.cyan);
        for (const l of wrap(d.role.toUpperCase(), sw)) {
            at(S, 3.6);
            const cs = 0.25;
            const lw = doc.getTextWidth(l) + cs * (l.length - 1);
            doc.text(l, scx - lw / 2, base(S.y, 3.6, 6.8), { charSpace: cs });
            S.y += 3.6;
        }
        S.y += 1.6;
        font('Inter', 'normal', 7, C.dim);
        for (const l of wrap(d.status, sw)) {
            at(S, 3.4);
            doc.text(l, scx, base(S.y, 3.4, 7), { align: 'center' });
            S.y += 3.4;
        }
        S.y += 5.5;

        const sideHeading = (label) => {
            at(S, 14);
            font('JBM', 'bold', 7.6, C.amber);
            doc.text(label.toUpperCase(), sx, base(S.y, 4, 7.6), { charSpace: 0.8 });
            S.y += 5.4;
            doc.setDrawColor(C.rule);
            doc.setLineWidth(0.25);
            doc.line(sx, S.y, sx + sw, S.y);
            S.y += 4.2;
        };

        // Contact
        sideHeading(d.labels.contact);
        const isz = 3.8, rowH = 5.6, tx = sx + isz + 2.4;
        for (const c of d.contact) {
            at(S, rowH);
            doc.addImage(imgs.icons[c.icon], 'PNG', sx, S.y + (rowH - isz) / 2 - 0.4, isz, isz);
            font('Inter', 'normal', 7.3, C.cyan);
            const by = base(S.y, rowH, 7.3) - 0.4;
            doc.text(c.label, tx, by);
            doc.link(sx, S.y, sw, rowH - 0.6, { url: c.href });
            S.y += rowH;
        }
        S.y += 4;

        // Skills
        sideHeading(d.labels.skills);
        for (const s of d.skills) {
            const textLines = (font('Inter', 'normal', 7.1, C.soft), wrap(s.text, sw));
            const lh = pt(7.1) * 1.42;
            at(S, 4.6 + textLines.length * lh + 2.8);
            font('Inter', 'bold', 8, C.white);
            doc.text(s.title, sx, base(S.y, 4.4, 8));
            S.y += 4.6;
            font('Inter', 'normal', 7.1, C.soft);
            for (const l of textLines) {
                doc.text(l, sx, base(S.y, lh, 7.1));
                S.y += lh;
            }
            S.y += 2.8;
        }
        S.y += 1.4;

        // Languages
        sideHeading(d.labels.languages);
        for (const l of d.languages) {
            at(S, 9.2);
            font('Inter', 'bold', 7.8, C.white);
            doc.text(l.name, sx, base(S.y, 4, 7.8));
            font('Inter', 'normal', 7, C.dim);
            doc.text(l.note, sx, base(S.y + 4, 3.6, 7));
            S.y += 9.2;
        }

        // ---------------------------------------------------------------- MAIN
        const M = cols.main;

        const mainHeading = (label, keep) => {
            at(M, 11 + keep);
            font('JBM', 'bold', 8.6, C.ink);
            doc.text(label.toUpperCase(), MAIN_X, base(M.y, 4.2, 8.6), { charSpace: 0.9 });
            M.y += 5.2;
            doc.setDrawColor(C.cyan);
            doc.setLineWidth(0.5);
            doc.line(MAIN_X, M.y, MAIN_X + MAIN_W, M.y);
            M.y += 4.2;
        };

        // Summary
        mainHeading(d.labels.summary, 12);
        drawRich(M, d.summary, MAIN_X, MAIN_W, 8.4, 1.62, C.body, C.ink, 'Inter', 6.5);

        // Experience
        mainHeading(d.labels.experience, 22);
        const BUL_IND = 4;
        for (const job of d.experience) {
            // Header block (kept together with the first bullet)
            font('JBM', 'normal', 7, C.teal);
            const datesW = doc.getTextWidth(job.dates);
            font('InterB', 'normal', 9, C.ink);
            const compLines = wrap(job.company, MAIN_W - datesW - 4);
            font('Inter', 'bold', 8, C.teal);
            const roleLines = wrap(job.role, MAIN_W);
            const firstBullets = job.groups[0].bullets[0];
            const firstH = Math.min(layoutRich(firstBullets, 7.6, MAIN_W - BUL_IND, 'Inter').length, 2) * pt(7.6) * BLH;
            const headH = compLines.length * 4.2 + (job.companyNote ? 3.6 : 0) + roleLines.length * 3.8 + 1.4;
            at(M, headH + firstH);

            font('InterB', 'normal', 9, C.ink);
            compLines.forEach((l, i) => doc.text(l, MAIN_X, base(M.y + i * 4.2, 4.2, 9)));
            font('JBM', 'normal', 7, C.teal);
            doc.text(job.dates, MAIN_X + MAIN_W, base(M.y, 4.2, 7), { align: 'right' });
            M.y += compLines.length * 4.2;
            if (job.companyNote) {
                font('Inter', 'italic', 7, C.note);
                doc.text(job.companyNote, MAIN_X, base(M.y, 3.6, 7));
                M.y += 3.6;
            }
            font('Inter', 'bold', 8, C.teal);
            roleLines.forEach((l, i) => doc.text(l, MAIN_X, base(M.y + i * 3.8, 3.8, 8)));
            M.y += roleLines.length * 3.8 + 1.4;

            for (const g of job.groups) {
                if (g.sub) {
                    at(M, 4.6 + 6);
                    M.y += 1;
                    font('Inter', 'bold', 7.8, C.head);
                    doc.text(g.sub, MAIN_X, base(M.y, 3.8, 7.8));
                    M.y += 3.8;
                }
                for (const b of g.bullets) {
                    const lh = pt(7.6) * BLH;
                    const lines = layoutRich(b, 7.6, MAIN_W - BUL_IND, 'Inter');
                    let i = 0;
                    while (i < lines.length) {
                        const left = lines.length - i;
                        let fit = Math.floor((BOTTOM - M.y + 1e-6) / lh);
                        if (fit >= left) fit = left;
                        else if (fit < 2) fit = 0;
                        else if (left - fit < 2) fit = left - 2;
                        if (fit === 0) { M.page += 1; M.y = TOP; at(M, 0); continue; }
                        at(M, fit * lh);
                        if (i === 0) {
                            doc.setFillColor(C.cyan);
                            doc.circle(MAIN_X + 1.1, base(M.y, lh, 7.6) - 0.85, 0.42, 'F');
                        }
                        for (const line of lines.slice(i, i + fit)) {
                            const by = base(M.y, lh, 7.6);
                            for (const word of line) {
                                doc.setFont('Inter', word.bold ? 'bold' : word.ital ? 'italic' : 'normal');
                                doc.setFontSize(7.6);
                                doc.setTextColor(word.bold ? C.head : C.body);
                                doc.text(word.w, MAIN_X + BUL_IND + word.x, by);
                            }
                            M.y += lh;
                        }
                        i += fit;
                        if (i < lines.length) { M.page += 1; M.y = TOP; at(M, 0); }
                    }
                    M.y += BGAP;
                }
            }
            if (job.skillsLine) {
                font('Inter', 'bold', 7.4, C.head);
                const ls = wrap(job.skillsLine, MAIN_W);
                at(M, ls.length * 3.6 + 2);
                M.y += 1;
                ls.forEach((l) => { doc.text(l, MAIN_X, base(M.y, 3.6, 7.4)); M.y += 3.6; });
            }
            M.y += 3.2;
        }

        // Education
        mainHeading(d.labels.education, 24);
        for (const e of d.education) {
            font('JBM', 'normal', 7, C.teal);
            const datesW = doc.getTextWidth(e.dates);
            font('InterB', 'normal', 8.8, C.ink);
            const degLines = wrap(e.degree, MAIN_W - datesW - 4);
            font('Inter', 'bold', 7.8, C.teal);
            const orgLines = wrap(e.org, MAIN_W);
            let total = degLines.length * 4.2 + orgLines.length * 3.8 + 1.4;
            const lineLayouts = e.lines.map((l) => layoutRich(l, 7.6, MAIN_W, 'Inter'));
            total += lineLayouts.reduce((a, l) => a + l.length * pt(7.6) * BLH + 0.8, 0);
            at(M, total);

            font('InterB', 'normal', 8.8, C.ink);
            degLines.forEach((l, i) => doc.text(l, MAIN_X, base(M.y + i * 4.2, 4.2, 8.8)));
            font('JBM', 'normal', 7, C.teal);
            doc.text(e.dates, MAIN_X + MAIN_W, base(M.y, 4.2, 7), { align: 'right' });
            M.y += degLines.length * 4.2;
            font('Inter', 'bold', 7.8, C.teal);
            orgLines.forEach((l) => { doc.text(l, MAIN_X, base(M.y, 3.8, 7.8)); M.y += 3.8; });
            M.y += 1.4;
            for (const lines of lineLayouts) {
                const lh = pt(7.6) * BLH;
                for (const line of lines) {
                    const by = base(M.y, lh, 7.6);
                    for (const word of line) {
                        doc.setFont('Inter', word.bold ? 'bold' : word.ital ? 'italic' : 'normal');
                        doc.setFontSize(7.6);
                        doc.setTextColor(word.bold ? C.head : C.body);
                        doc.text(word.w, MAIN_X + word.x, by);
                    }
                    M.y += lh;
                }
                M.y += 0.8;
            }
            M.y += 3.6;
        }

        // Sidebar footer on every page
        const total = doc.getNumberOfPages();
        for (let p = 1; p <= total; p++) {
            doc.setPage(p);
            font('JBM', 'normal', 6, C.faint);
            doc.text('SADEQISAAC.COM', SIDE_PAD, PH - 9, { charSpace: 0.5 });
            doc.text(`${p} / ${total}`, SIDE_W - SIDE_PAD, PH - 9, { align: 'right' });
        }
        return gen;
    }

    async function createDoc(lang) {
        const d = window.CV_DATA[lang];
        if (!d) throw new Error('Unknown CV language: ' + lang);
        const { jsPDF } = window.jspdf;
        const [fonts, imgs] = await Promise.all([loadFonts(), loadImages()]);

        const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
        for (const f of fonts) {
            doc.addFileToVFS(f.file, f.data);
            doc.addFont(f.file, f.fam, f.style);
        }
        doc.setProperties({
            title: `${d.name} — CV`,
            subject: d.role,
            author: d.name.replace(/,.*$/, ''),
            keywords: d.keywords,
            creator: 'sadeqisaac.com'
        });
        if (doc.setLanguage) { try { doc.setLanguage(d.lang); } catch (e) { /* unsupported tag */ } }
        build(doc, d, imgs);
        return doc;
    }

    window.CVPdf = {
        create: createDoc,
        async download(lang) {
            const doc = await createDoc(lang);
            doc.save(window.CV_DATA[lang].docTitle + '.pdf');
        }
    };
})();
