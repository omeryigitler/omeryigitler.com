        let projectModalVersion = 0;
        function clearProjectInvitation() {
            projectModalVersion++;
            document.getElementById('project-invitation')?.remove();
        }

        function renderProjectInvitation(projectId, state = {}) {
            const panel = document.createElement('section');
            panel.id = 'project-invitation';
            panel.className = 'rounded-xl border border-white/10 p-4 space-y-3 text-sm text-gray-200';
            document.getElementById('project-invitation')?.remove();
            document.getElementById('tab-overview').append(panel);
            function add(tag, text, classes = '') {
                const el = document.createElement(tag);
                el.textContent = text;
                el.className = classes;
                panel.append(el);
                return el;
            }
            function button(text, handler) {
                const el = add('button', text, 'mr-2 rounded-xl border border-white/10 px-4 py-3 text-taurusGold hover:bg-white/5');
                el.type = 'button';
                el.onclick = handler;
            }
            add('h4', 'Client brief', 'text-taurusGold text-xs font-bold uppercase tracking-widest');
            const notice = add('p', '', 'text-xs text-gray-400');
            notice.setAttribute('role', 'status');
            if (state.status === 'submitted') {
                notice.textContent = 'Received · invitation closed';
                const fields = { business: 'Business', email: 'Contact email', brand: 'Brand', assets: 'Shared folder',
                    goals: 'Goals', pages: 'Pages & features', domain: 'Domain', hosting: 'Hosting preference' };
                for (const [field, label] of Object.entries(fields)) {
                    const value = state.answers?.[field];
                    if (!value) continue;
                    add('h5', label, 'text-xs text-gray-400');
                    add('p', value, 'whitespace-pre-wrap break-words').style.overflowWrap = 'anywhere';
                }
                return;
            }
            const pending = state.status === 'pending' && state.expiresAt > Date.now();
            notice.textContent = pending ? 'Awaiting reply · expires ' + new Date(state.expiresAt).toLocaleString() :
                (state.status === 'revoked' ? 'Revoked. ' : state.status === 'pending' ? 'Expired. ' : '') +
                'Create a single-use link valid for seven days. Share it privately. No automatic email.';
            if (state.token) {
                const link = add('input', '', 'w-full rounded-xl bg-white/5 p-3');
                link.setAttribute('aria-label', 'Private invitation link');
                link.readOnly = true;
                link.value = location.origin + '/onboarding.html#' + projectId + '.' + state.token;
                link.onfocus = () => link.select();
                add('p', 'Copy before closing. The link cannot be recovered.', 'text-xs text-gray-400');
                button('Copy link', async () => {
                    try {
                        await navigator.clipboard.writeText(link.value);
                        feedback.textContent = 'Copied.';
                    } catch {
                        link.focus();
                        link.select();
                        feedback.textContent = 'Copy the selected link manually.';
                    }
                });
            }
            button(pending ? 'Replace link' : 'Create link', () => change('create'));
            if (pending) button('Revoke', () => change('revoke'));
            const feedback = add('p', '', 'text-xs text-gray-400');
            feedback.setAttribute('role', 'status');
            async function change(action) {
                const buttons = panel.querySelectorAll('button');
                buttons.forEach(el => { el.disabled = true; });
                try {
                    if (pending && !await systemConfirm(action === 'create' ? 'REPLACE LINK' : 'REVOKE LINK',
                        'The current invitation will stop working immediately.', 'alert-triangle')) return;
                    if (!panel.isConnected) return;
                    feedback.textContent = 'Updating…';
                    const response = await fetch('/api/agent?action=studio-onboarding-' + action, {
                        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ projectId })
                    });
                    const data = await response.json();
                    if (!response.ok || !data.ok) {
                        feedback.textContent = data.error || 'Reopen this project to check invitation status.';
                        return;
                    }
                    if (panel.isConnected) renderProjectInvitation(projectId, data);
                } catch {
                    feedback.textContent = 'Update unconfirmed. Reopen this project to check invitation status.';
                } finally {
                    buttons.forEach(el => { el.disabled = false; });
                }
            }
        }

        const handoverTasks = {
            access: 'Client access confirmed for domain, repository and hosting',
            billing: 'Billing and renewal responsibilities agreed',
            delivery: 'Source files, backup and documentation delivered',
            signoff: 'Client approval and support terms recorded'
        };
        function renderHandover(saved = {}) {
            const panel = document.getElementById('studio-accounts');
            if (!panel) return;
            const title = document.createElement('h4');
            title.className = 'text-taurusGold text-xs font-bold uppercase tracking-widest';
            title.textContent = 'Handover';
            panel.append(title);
            for (const [key, description] of Object.entries(handoverTasks)) {
                const label = document.createElement('label');
                label.className = 'flex gap-3 items-center text-sm text-gray-200';
                const input = document.createElement('input');
                input.id = 'handover-' + key;
                input.type = 'checkbox';
                input.checked = saved[key] === true;
                label.append(input, description);
                panel.append(label);
            }
        }
        function readHandover(previous = {}) {
            const saved = { ...previous };
            for (const key of Object.keys(handoverTasks)) {
                const input = document.getElementById('handover-' + key);
                if (input) saved[key] = input.checked;
            }
            return saved;
        }
