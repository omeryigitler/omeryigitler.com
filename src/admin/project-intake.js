        // Messages, mobile shortcuts and accepted proposals share one confirmation.
        let intakeVersion = 0;

        function closeMessageModal() {
            intakeVersion++;
            document.getElementById('message-modal').classList.add('hidden');
        }

        function openMessageModal(messageId) {
            const message = messagesMap[messageId];
            if (!message) return;
            if (message.status === 'new') toggleMessageStatus(messageId, 'new');
            return reviewIntake({ messageId }, message);
        }

        async function openLinkedProject(projectId, pricing = false) {
            closeMessageModal();
            switchTab('projects');
            await openProjectModal(projectId);
            if (pricing && editingProjectId === projectId && currentProjectData) await calculatePriceForProject();
        }

        async function requestIntake(body) {
            const response = await fetch('/api/agent?action=studio-lead-process', {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            const result = await response.json();
            if (!response.ok || !result.ok) throw new Error(result.error || 'Reopen this request to check its status.');
            return result;
        }

        function intakeDetails(preview) {
            const { messageId, quoteId, source, fields, proposal, budget, currency } = preview;
            const labels = { country: 'Market', siteType: 'Website', designType: 'Design', pageCount: 'Pages',
                deliverySpeed: 'Delivery', maintenanceLevel: 'Maintenance', selectedAddons: 'Add-ons',
                hasSeo: 'SEO', isMultiLang: 'Multilingual', hasGraphics: 'Graphics', hasUx: 'UX', hasCrm: 'CRM' };
            const rows = [['Source', [messageId ? 'Message ' + messageId : 'Proposal ' + quoteId, source].filter(Boolean).join(' · ')]];
            for (const [key, value] of Object.entries(fields)) {
                if (Array.isArray(value) && !value.length) continue;
                rows.push([labels[key], value === true ? 'Yes' : Array.isArray(value) ? value.join(', ') : value]);
            }
            if (proposal) rows.push(['Proposal', [proposal, currency && settlementMoney(Math.round(budget * 100), currency)].filter(Boolean).join(' · ')]);
            return '<h4 class="text-taurusGold font-bold">Project preview</h4><dl class="grid grid-cols-2 gap-2 text-xs">' +
                rows.map(([label, value]) => '<dt class="text-gray-400">' + label + '</dt><dd class="break-words">' +
                    escapeAdminText(value) + '</dd>').join('') + '</dl>';
        }

        async function reviewIntake(source, message = {}) {
            const version = ++intakeVersion;
            const current = () => intakeVersion === version;
            const panel = document.getElementById('intake-preview');
            const notice = document.getElementById('intake-status');
            const project = document.getElementById('intake-project');
            const pricing = document.getElementById('intake-pricing');
            const setContact = (contact, description) => {
                document.getElementById('modal-name').textContent = contact.name || '';
                document.getElementById('modal-email').textContent = contact.email || '';
                document.getElementById('message-detail-content').textContent = description || '';
            };
            setContact(message, message.message);
            document.getElementById('modal-date').textContent = message.timestamp?.toDate?.().toLocaleString() || '';
            panel.replaceChildren();
            project.onclick = pricing.onclick = null;
            panel.parentElement.scrollTop = 0;
            notice.textContent = 'Checking project links…';
            project.disabled = pricing.disabled = true;
            project.textContent = 'Create project';
            pricing.textContent = 'Create & price';
            document.getElementById('message-modal').classList.remove('hidden');
            try {
                const result = await requestIntake(source);
                if (!current()) return;
                if (result.projectId) {
                    if (source.quoteId) return openLinkedProject(result.projectId);
                    panel.textContent = 'This request is already linked to a project.';
                    notice.textContent = '';
                    project.textContent = 'Open project';
                    pricing.textContent = 'Open pricing';
                    project.onclick = () => openLinkedProject(result.projectId);
                    pricing.onclick = () => openLinkedProject(result.projectId, true);
                    project.disabled = pricing.disabled = false;
                    return;
                }
                const { preview } = result;
                setContact(preview.contact, preview.description);
                panel.innerHTML = intakeDetails(preview);
                const clients = db.collection('clients');
                const docs = preview.clientId ? [await clients.doc(preview.clientId).get()] : (await clients.get()).docs;
                if (!current()) return;
                if (!docs.every(doc => doc.exists)) throw new Error('The linked client is no longer available.');
                const choices = document.createElement('fieldset');
                choices.innerHTML = '<legend class="mb-2 font-bold">Project client</legend>';
                panel.append(choices);
                let choice;
                const add = (title, client, id) => {
                    const row = document.createElement('label');
                    row.className = 'flex items-center gap-3 p-3 border border-white/10 rounded-xl cursor-pointer mb-1';
                    const radio = document.createElement('input');
                    radio.type = 'radio';
                    radio.name = 'intake-client';
                    radio.value = id || '';
                    const detail = document.createElement('span');
                    detail.className = 'break-words min-w-0';
                    detail.textContent = [title, client.name, client.email, id && '#' + id].filter(Boolean).join(' · ');
                    row.append(radio, detail);
                    choices.append(row);
                    radio.onchange = () => {
                        choice = id ? { clientId: id } : { newClient: true };
                        notice.textContent = 'Project for ' + (client.name || client.email);
                        project.disabled = pricing.disabled = false;
                    };
                    if (preview.clientId) { radio.checked = true; radio.onchange(); }
                };
                notice.textContent = 'Select a client to continue.';
                if (!preview.clientId && (preview.contact.name || preview.contact.email)) add('New client', preview.contact);
                if (docs.length > 4) {
                    const search = document.createElement('input');
                    search.placeholder = 'Find an existing client';
                    search.setAttribute('aria-label', search.placeholder);
                    search.type = 'search';
                    search.className = 'w-full rounded-xl bg-white/5 px-3 py-2 my-2';
                    search.oninput = () => {
                        for (const row of choices.querySelectorAll('label')) {
                            if (row.firstChild.value && !row.firstChild.checked) row.classList.toggle('hidden', !row.textContent.toLowerCase().includes(search.value.toLowerCase()));
                        }
                    };
                    choices.append(search);
                }
                for (const doc of docs) add(preview.clientId ? 'Linked client' : '', doc.data(), doc.id);
                if (!choices.querySelector('label')) notice.textContent = 'A client name or email is required.';
                async function confirm(openPricing) {
                    if (!choice || project.disabled) return;
                    choices.disabled = project.disabled = pricing.disabled = true;
                    notice.textContent = 'Linking project…';
                    try {
                        const saved = await requestIntake({ ...source, ...choice, confirm: true, version: result.version });
                        if (current()) await openLinkedProject(saved.projectId, openPricing);
                    } catch (error) {
                        if (!current()) return;
                        notice.textContent = error.message || 'Reopen the request before retrying.';
                        choices.disabled = project.disabled = pricing.disabled = false;
                    }
                }
                project.onclick = () => confirm(false);
                pricing.onclick = () => confirm(true);
            } catch (error) {
                if (current()) notice.textContent = error.message || 'Could not load client records. Reopen this request.';
            }
        }
