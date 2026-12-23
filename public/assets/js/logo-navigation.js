/* One listener for both portfolio headers. Leave modified links to the browser. */
(() => {
    const logo = document.querySelector('a.logo-container');
    if (!logo) return;
    const home = logo.getAttribute('href') === '#';
    let taps = 0, timer;
    function reset() {
        clearTimeout(timer);
        taps = 0;
    }
    logo.style.touchAction = 'manipulation';
    logo.addEventListener('click', event => {
        if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
            reset();
            return;
        }
        event.preventDefault();
        clearTimeout(timer);
        if (++taps === 3) {
            reset();
            window.taurus_set_internal?.();
            location.assign('https://start.omeryigitler.com/');
            return;
        }
        // On Projects the first click would otherwise unload the page before tap three.
        timer = setTimeout(() => {
            reset();
            if (!home) location.assign(logo.href);
        }, 550);
        if (home && taps === 1) window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    document.addEventListener('pointerdown', event => { if (!logo.contains(event.target)) reset(); });
    window.addEventListener('pagehide', reset);
})();
