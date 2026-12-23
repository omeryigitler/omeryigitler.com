/* Startpage owns the Taurus calendar. The original form controls retain their
   ISO values, constraints, validation and input/change listeners. */
(() => {
    let enabled = false;
    window.enableTaurusDates = origin => {
        if (enabled || origin !== 'https://start.omeryigitler.com' || parent === window || !window.MessageChannel) return;
        enabled = true;
        const format = new Intl.DateTimeFormat('en-GB', {
            day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
        });
        const controls = new Map();
        const activeVersion = () => typeof projectModalVersion === 'number' ? projectModalVersion : 0;
        function upgrade(input) {
            if (controls.has(input)) return;
            const label = input.getAttribute('aria-label') || input.labels?.[0]?.textContent.trim() || 'Date';
            const trigger = document.createElement('button');
            trigger.type = 'button';
            trigger.className = 'taurus-date-trigger';
            trigger.setAttribute('aria-haspopup', 'dialog');
            trigger.setAttribute('aria-expanded', 'false');
            const caption = document.createElement('span');
            trigger.append(caption);
            input.after(trigger);
            input.classList.add('taurus-date-source');
            input.setAttribute('aria-hidden', 'true');
            input.tabIndex = -1;
            const sync = () => {
                const text = input.valueAsDate ? format.format(input.valueAsDate) : 'Select date';
                if (caption.textContent !== text) {
                    caption.textContent = text;
                    trigger.setAttribute('aria-label', label + ', ' + text);
                }
                const disabled = input.disabled || input.readOnly;
                if (trigger.disabled !== disabled) trigger.disabled = disabled;
                if (trigger.hidden !== input.hidden) trigger.hidden = input.hidden;
            };
            controls.set(input, sync);
            input.addEventListener('focus', () => trigger.focus());
            input.addEventListener('click', event => { event.preventDefault(); trigger.click(); });
            input.addEventListener('input', sync);
            input.addEventListener('change', sync);
            trigger.addEventListener('click', () => {
                if (trigger.getAttribute('aria-expanded') === 'true' || trigger.disabled) return;
                const { value, min, max, required } = input;
                const version = activeVersion();
                const { port1, port2 } = new MessageChannel();
                trigger.setAttribute('aria-expanded', 'true');
                port1.onmessage = ({ data }) => {
                    port1.close();
                    trigger.setAttribute('aria-expanded', 'false');
                    if (!input.isConnected || !trigger.getClientRects().length || input.disabled || input.readOnly ||
                        input.closest('[inert]') || version !== activeVersion() || value !== input.value) return;
                    trigger.focus({ preventScroll: true });
                    if (typeof data !== 'string' || (data === '' && input.required)) return;
                    // Recheck the live limits and the browser's calendar validity before writing.
                    const probe = input.cloneNode(false);
                    probe.value = data;
                    if (probe.value !== data || !probe.validity.valid) return;
                    input.value = data;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                };
                parent.postMessage({ type: 'taurus:agency:pick-date', value, min, max, required }, origin, [port2]);
            });
            sync();
        }
        function syncAll() {
            for (const [input, sync] of controls) {
                if (!input.isConnected) controls.delete(input);
                else sync();
            }
        }
        document.querySelectorAll('input[type=date]').forEach(upgrade);
        // Renewals, maintenance, payments and request forms are rendered on demand.
        new MutationObserver(changes => {
            for (const change of changes) {
                for (const node of change.addedNodes) {
                    if (node.nodeType !== Node.ELEMENT_NODE) continue;
                    if (node.matches('input[type=date]')) upgrade(node);
                    else node.querySelectorAll('input[type=date]').forEach(upgrade);
                }
            }
            syncAll();
        }).observe(document.body, { childList: true, subtree: true, attributes: true,
            attributeFilter: ['disabled', 'readonly', 'hidden', 'value'] });
        document.addEventListener('reset', () => queueMicrotask(syncAll), true);
    };
})();
