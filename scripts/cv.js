// CV page UI: export dropdown + PDF download.
(function () {
    'use strict';

    const btn = document.getElementById('exportBtn');
    const dropdown = document.getElementById('dropdownContent');
    if (!btn || !dropdown) return;

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        dropdown.classList.toggle('show-dropdown');
    });

    document.addEventListener('click', (e) => {
        if (dropdown.classList.contains('show-dropdown') && !dropdown.contains(e.target) && e.target !== btn) {
            dropdown.classList.remove('show-dropdown');
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') dropdown.classList.remove('show-dropdown');
    });

    window.exportCV = async function (lang) {
        const key = lang === 'spanish' ? 'es' : lang === 'english' ? 'en' : lang;
        const trigger = dropdown.querySelector(`a[data-lang="${key}"]`);
        if (trigger) trigger.classList.add('exporting');
        try {
            await window.CVPdf.download(key);
            dropdown.classList.remove('show-dropdown');
        } catch (err) {
            console.error('PDF export failed:', err);
            alert('Something went wrong generating the PDF. Please try again.');
        } finally {
            if (trigger) trigger.classList.remove('exporting');
        }
    };
})();
