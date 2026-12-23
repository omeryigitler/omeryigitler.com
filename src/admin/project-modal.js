        // --- ADVANCED PROJECT MODAL LOGIC ---
        let currentProjectData = null; // Store for PDF generation
        let currentTab = 'overview';
        let projectSaveBusy = false;
        let initialProjectInputs = null;

        // Only fields saved by Save Changes. Exclude the independent request,
        // payment and roadmap editors and the generated select-menu buttons.
        function projectInputValues() {
            const values = {};
            for (const field of document.querySelectorAll('#project-form :is(input,select,textarea), #tab-studio :is(input,select,textarea)')) {
                if (!field.id || field.closest('#studio-support')) continue;
                values[field.id] = field.type === 'checkbox' ? field.checked : field.validity?.badInput ? null : field.value;
            }
            return values;
        }

        function projectChangedFields() {
            if (!initialProjectInputs) return [];
            const values = projectInputValues();
            return Object.keys(values).filter(key => values[key] !== initialProjectInputs[key]);
        }


        // Infrastructure is project-scoped metadata, not a credential vault or billing ledger.
        const studioProviders = ['Domain', 'GitHub', 'Vercel', 'Netlify', 'Cloudflare', 'Database', 'Email', 'Analytics', 'Other'];
        const studioParties = [['', 'Not recorded'], ['client', 'Client'], ['studio', 'Studio'],
            ['shared', 'Shared management'], ['third-party', 'Third party'], ['unknown', 'Unknown']];
        const studioDeliveryStatuses = [['', 'Not recorded'], ['pending', 'Pending'], ['ready', 'Ready for handover'],
            ['handed-over', 'Handed over'], ['not-applicable', 'Not applicable']];
        const studioCurrencies = ['', 'EUR', 'TRY', 'USD', 'GBP'];

        function studioAccountConfigured(record = {}) {
            return !!(record.owner || record.reference || record.managementOwner || record.renewalOwner ||
                studioCalendarDay(record.renewal) !== null || record.renewalFeeMinor != null ||
                record.renewalCurrency || record.deliveryStatus);
        }

        function studioAccountFollowUp(record = {}, now = new Date()) {
            if (!studioAccountConfigured(record) || record.owner === 'not-applicable')
                return { responsibility: [], days: null, deliveryPending: false };
            const responsibility = [];
            const assigned = value => ['client', 'studio', 'shared', 'third-party'].includes(value);
            if (!assigned(record.owner)) responsibility.push('ownership');
            if (!assigned(record.managementOwner)) responsibility.push('management');
            if (!assigned(record.renewalOwner) &&
                !(record.renewalOwner === 'not-applicable' && !record.renewal && record.renewalFeeMinor == null))
                responsibility.push('renewal responsibility');
            const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
            const date = studioCalendarDay(record.renewal);
            return { responsibility, days: date === null ? null : (date - today) / 86400000,
                deliveryPending: ['pending', 'ready'].includes(record.deliveryStatus) };
        }

        function studioRenewalLabel(days) {
            return days < 0 ? -days + 'd past' : days === 0 ? 'today' : 'in ' + days + 'd';
        }

        function studioFeeMinor(value) {
            if (value === '') return null;
            if (!/^\d{1,9}(?:[.,]\d{1,2})?$/.test(value))
                throw new Error('Enter a non-negative renewal fee with up to two decimals.');
            const [whole, fraction = ''] = value.split(/[.,]/);
            return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
        }

        function studioPublicReference(value) {
            // Accept public names, slugs and clean provider URLs. Do not copy
            // login details, email addresses, signed URLs or common token formats.
            return value.length <= 200 && (!value.includes(':') || /^https?:\/\//i.test(value)) &&
                !/[@?&#=\\]/.test(value) && !/[\x00-\x1f\x7f]/.test(value) &&
                !/(?:password|passphrase|api[ _-]?key|secret|recovery[ _-]?code|bearer)\s*[:=]/i.test(value) &&
                !/(?:gh[pousr]_|github_pat_|sk_(?:live|test)_|sk-|AIza|eyJ)[A-Za-z0-9_-]{12,}/.test(value) &&
                !/^[A-Za-z0-9_+=-]{32,}$/.test(value);
        }

        function renderStudioAccounts(accounts = {}) {
            const brief = document.getElementById('studio-brief');
            if (!brief) return;
            let panel = document.getElementById('studio-accounts');
            if (!panel) {
                panel = document.createElement('section');
                panel.id = 'studio-accounts';
                panel.className = 'space-y-3';
                brief.parentElement.after(panel);
            }
            panel.replaceChildren();
            const title = document.createElement('h4');
            title.className = 'text-taurusGold text-xs font-bold uppercase tracking-widest';
            title.textContent = 'Infrastructure & ownership';
            const hint = document.createElement('p');
            hint.className = 'text-xs text-gray-400';
            hint.textContent = 'Record service responsibilities and renewal costs. Use public project names or IDs only; never enter credentials or private account details. Costs do not affect the project balance. Save Changes to keep edits.';
            panel.append(title, hint);
            for (const provider of studioProviders) {
                const key = provider.toLowerCase();
                const record = accounts[key] || {};
                const section = document.createElement('details');
                section.className = 'border border-white/10 rounded-xl p-3 space-y-3';
                const summary = document.createElement('summary');
                summary.className = 'cursor-pointer text-sm font-bold text-gray-200 break-words';
                const notice = document.createElement('p');
                notice.className = 'text-xs text-yellow-400 break-words';
                notice.setAttribute('role', 'status');
                const row = document.createElement('div');
                row.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3';
                const field = (caption, control, name) => {
                    const label = document.createElement('label');
                    label.className = 'flex flex-col gap-2 min-w-0 text-xs text-gray-400';
                    label.textContent = caption;
                    control.id = 'studio-' + name + '-' + key;
                    control.className = 'w-full min-w-0 bg-black/30 border border-white/10 rounded-lg p-2 text-sm text-gray-200';
                    control.autocomplete = 'off';
                    label.append(control);
                    row.append(label);
                    return control;
                };
                const select = (caption, name, options, value) => {
                    const control = document.createElement('select');
                    // Keep unexpected historical selections rather than silently erase them.
                    if (value && !options.some(([choice]) => choice === value))
                        options = [...options, [value, 'Legacy: ' + value]];
                    for (const [choice, label] of options) {
                        const option = document.createElement('option');
                        option.value = choice;
                        option.textContent = label;
                        control.append(option);
                    }
                    control.value = value || '';
                    return field(caption, control, name);
                };
                const owner = select('Account owner', 'owner', [...studioParties, ['not-applicable', 'Not applicable']], record.owner);
                const reference = document.createElement('input');
                reference.type = 'text';
                reference.maxLength = 200;
                reference.placeholder = 'Public project name / ID';
                reference.value = record.reference || '';
                field('Service / account reference', reference, 'reference');
                const management = select('Management responsibility', 'management', studioParties, record.managementOwner);
                const renewer = select('Renewal responsibility', 'renewer', [...studioParties, ['not-applicable', 'No renewal required']], record.renewalOwner);
                const renewal = document.createElement('input');
                renewal.type = 'date';
                renewal.value = record.renewal || '';
                field('Renewal date', renewal, 'renewal');
                const fee = document.createElement('input');
                fee.type = 'text';
                fee.inputMode = 'decimal';
                fee.maxLength = 12;
                fee.placeholder = 'Not recorded';
                fee.value = Number.isSafeInteger(record.renewalFeeMinor) ? (record.renewalFeeMinor / 100).toFixed(2) : '';
                field('Renewal fee', fee, 'fee');
                const currency = select('Fee currency', 'currency', studioCurrencies.map(value => [value, value || 'Not recorded']), record.renewalCurrency);
                const delivery = select('Service handover', 'delivery', studioDeliveryStatuses, record.deliveryStatus);
                const updateNotice = () => {
                    const draft = { owner: owner.value, reference: reference.value.trim(), managementOwner: management.value,
                        renewalOwner: renewer.value, renewal: renewal.value, renewalFeeMinor: fee.value ? 0 : null,
                        renewalCurrency: currency.value, deliveryStatus: delivery.value };
                    const followUp = studioAccountFollowUp(draft);
                    const warnings = [];
                    if (followUp.responsibility.length) warnings.push('Clarify ' + followUp.responsibility.join(', '));
                    if (followUp.days !== null && followUp.days <= 30)
                        warnings.push('Renewal ' + studioRenewalLabel(followUp.days));
                    if (followUp.deliveryPending) warnings.push('Service handover pending');
                    summary.textContent = provider + ' · ' + (draft.owner === 'not-applicable' ? 'Not applicable' :
                        !studioAccountConfigured(draft) ? 'Not recorded' : warnings.length ? warnings.join(' · ') :
                            (studioParties.find(([value]) => value === draft.owner)?.[1] || 'Recorded'));
                    notice.textContent = warnings.join(' · ');
                    notice.hidden = !warnings.length;
                };
                row.addEventListener('input', updateNotice);
                row.addEventListener('change', updateNotice);
                updateNotice();
                section.append(summary, notice, row);
                panel.append(section);
            }
        }

        function readStudioAccounts(previous = {}) {
            const accounts = { ...previous };
            for (const provider of studioProviders) {
                const key = provider.toLowerCase();
                const control = name => document.getElementById('studio-' + name + '-' + key);
                const owner = control('owner');
                if (!owner) continue;
                const old = previous[key] || {};
                const reference = control('reference').value.trim();
                const renewal = control('renewal').value || (studioCalendarDay(old.renewal) === null ? old.renewal || '' : '');
                const fee = control('fee').value.trim();
                const currency = control('currency').value;
                const invalid = (name, message) => {
                    const field = control(name);
                    const error = new Error(provider + ': ' + message);
                    error.studioField = field;
                    throw error;
                };
                if (reference !== (old.reference || '') && !studioPublicReference(reference))
                    invalid('reference', 'Use a public service name, ID or clean URL, not credentials or private details.');
                if (control('renewal').validity?.badInput || (renewal && renewal !== old.renewal && studioCalendarDay(renewal) === null))
                    invalid('renewal', 'Enter a valid calendar date.');
                let renewalFeeMinor;
                try { renewalFeeMinor = studioFeeMinor(fee); }
                catch (error) { invalid('fee', error.message); }
                if (renewalFeeMinor !== null && !currency)
                    invalid('currency', 'Choose the renewal fee currency.');
                const record = { ...old, owner: owner.value, reference, renewal,
                    managementOwner: control('management').value, renewalOwner: control('renewer').value,
                    renewalFeeMinor, renewalCurrency: currency, deliveryStatus: control('delivery').value };
                // Do not materialize unused provider records or drop historical fields.
                if (Object.hasOwn(previous, key) || studioAccountConfigured(record)) accounts[key] = record;
            }
            return accounts;
        }

        function readProjectDelivery(data) {
            const input = document.getElementById('p-delivery-on');
            if (!input) return {};
            const date = input.value;
            if (input.validity?.badInput || (date && (date < '0001-01-01' || studioCalendarDay(date) === null))) {
                switchProjectTab('overview');
                input.focus();
                systemAlert('CHECK DELIVERY DATE', 'Enter a valid calendar date or leave the field empty.', 'alert-triangle');
                return null;
            }
            // Avoid migrating an untouched record. Clearing must also clear a valid fallback.
            if (date === projectDeliveryOn(data)) return {};
            const patch = { dueDate: date || null };
            if (studioCalendarDay(data.deliveryDate) !== null) patch.deliveryDate = date || null;
            return patch;
        }

        function resetProjectDetails() {
            document.getElementById('project-settlement')?.remove();
            clearProjectInvitation();
            initialProjectInputs = null;
            currentProjectData = editingProjectId = null;
            pricingContextProjectId = pricingContextMessageId = null;
            document.getElementById('project-form')?.reset();
            const identity = document.getElementById('project-identity');
            if (identity) {
                identity.hidden = true;
                const client = document.getElementById('manual-client');
                client.onchange = null;
                client.replaceChildren();
                client.parentElement.querySelector('[role="listbox"]')?.replaceChildren();
                document.getElementById('p-client').readOnly = document.getElementById('p-email').readOnly = false;
            }
            for (const id of ['project-costs', 'project-backups']) {
                const section = document.getElementById(id);
                if (section) {
                    section.hidden = true;
                    section.dataset.dirty = section.dataset.busy = 'false';
                }
            }
            for (const id of ['studio-brief', 'studio-references', 'studio-sitemap', 'studio-notes']) {
                const input = document.getElementById(id);
                if (input) input.value = '';
            }
            for (const input of document.querySelectorAll?.('#tab-studio input[type="checkbox"]') || []) input.checked = false;
            for (const id of ['project-costs', 'project-backups', 'project-timeline', 'studio-launch',
                'studio-accounts', 'studio-maintenance', 'studio-support', 'roadmap-container',
                'finance-breakdown-list', 'finance-total-display', 'finance-currency', 'p-source', 'p-header-id',
                'p-header-date', 'p-modal-title', 'spec-site-type', 'spec-design-type', 'spec-page-count', 'spec-delivery', 'spec-addons']) {
                document.getElementById(id)?.replaceChildren?.();
            }
            const support = document.getElementById('studio-support');
            if (support) support.requestState = null;
            for (const id of ['btn-doc-quote', 'btn-doc-contract']) {
                const button = document.getElementById(id);
                if (!button) continue;
                button.onclick = null;
                button.disabled = true;
                button.textContent = 'Save project first';
            }
            for (const id of ['p-delete-btn', 'p-tech-specs']) document.getElementById(id)?.classList?.add('hidden');
        }

        async function openProjectModal(id = null, providedDocs = null, initialTab = 'overview', initialSection = '', initialRecord = '') {
            resetProjectDetails();
            const version = projectModalVersion;
            renderRoadmap();
            renderStudioAccounts();
            renderHandover();
            renderStudioMaintenance();
            renderStudioSupport();
            editingProjectId = id;
            const modal = document.getElementById('project-modal');
            modal.classList.remove('hidden');
            document.body.style.overflow = 'hidden';
            document.getElementById('p-modal-title').innerText = id ? 'LOADING PROJECT…' : 'NEW PROJECT';
            document.getElementById('p-header-id').innerText = id ? '' : '#NEW';
            switchProjectTab('overview');
            setWorkflowUI('lead', false);
            document.getElementById('finance-breakdown-list').innerHTML = '<div class="text-center text-gray-500 py-10 italic">No financial data available.</div>';
            document.getElementById('finance-total-display').innerText = '---';

            if (id) {
                try {
                    const doc = await db.collection('projects').doc(id).get();
                    if (version !== projectModalVersion) return;
                    if (!doc.exists) throw new Error('Project not found.');
                    const d = doc.data();
                    if (d.trashedAt) {
                        dismissProjectModal();
                        systemAlert('PROJECT IN TRASH', 'Restore this project from Trash in Projects to open it again.', 'alert-triangle');
                        return;
                    }

                    // --- RACE CONDITION FIX ---
                    // If we just uploaded docs, Firestore reads might be stale. Use providedDocs override.
                    if (providedDocs) {
                        d.documents = { ...(d.documents || {}), ...providedDocs };
                    }

                    currentProjectData = { ...d, id };
                    pricingContextProjectId = id;
                    pricingContextMessageId = d.messageId || d.sourceMessageId || null;

                    renderProjectInvitation(id, d.onboarding || {});
                    const source = document.getElementById('p-source');
                    if (pricingContextMessageId) source.textContent = ['Message ' + pricingContextMessageId, d.source].filter(Boolean).join(' · ');
                    else if (d.quoteId) source.textContent = 'Proposal ' + d.quoteId;
                    // --- POPULATE HEADER ---
                    document.getElementById('p-header-id').innerText = '#' + (d.projectNumber || 'UNK');
                    document.getElementById('p-header-date').innerText = d.createdAt?.toDate?.().toISOString().slice(0, 10) || '';
                    document.getElementById('p-modal-title').innerText = (d.projectName || d.name || 'PROJECT').toUpperCase();

                    // --- POPULATE OVERVIEW TAB ---
                    document.getElementById('p-client').value = d.clientName || '';
                    document.getElementById('p-email').value = d.clientEmail || '';
                    document.getElementById('p-name').value = d.projectName || d.name || '';
                    document.getElementById('p-status').value = d.status || 'active';
                    document.getElementById('p-delivery-on').value = projectDeliveryOn(d);
                    document.getElementById('p-requests').value = d.description || d.requests || d.notes || ''; // Fallback chain
                    document.getElementById('p-delete-btn').classList.remove('hidden');

                    // TECH SPECS (From Breakdown or Description)
                    const specsDiv = document.getElementById('p-tech-specs');
                    if (d.siteType || (d.description && d.description.includes('--- TECHNICAL CONFIGURATION ---'))) {
                        specsDiv.classList.remove('hidden');
                        // Extract from structured fields (preferred) or parse description
                        document.getElementById('spec-site-type').innerText = d.siteType || extractVal(d.description, 'Project Type');
                        document.getElementById('spec-design-type').innerText = d.designType || extractVal(d.description, 'Design Style');
                        document.getElementById('spec-page-count').innerText = d.pageCount || extractVal(d.description, 'Page Count');
                        document.getElementById('spec-delivery').innerText = d.deliverySpeed || extractVal(d.description, 'Delivery');

                        // Addons
                        const addonsContainer = document.getElementById('spec-addons');
                        const addonsList = d.selectedAddons || extractVal(d.description || '', 'Addons').split(',').filter(x => x.trim().length > 0 && x !== 'N/A');

                        if (addonsList.length > 0) {
                            addonsContainer.innerHTML = addonsList.map(addon =>
                                `<span class="px-2 py-0.5 rounded bg-taurusGold/10 text-taurusGold text-[10px] font-bold border border-taurusGold/20">${escapeAdminText(addon)}</span>`
                            ).join('');
                        } else {
                            addonsContainer.innerHTML = '<span class="text-xs text-gray-500 italic">No add-ons selected</span>';
                        }
                    } else {
                        specsDiv.classList.add('hidden');
                    }

                    // --- POPULATE FINANCIALS TAB ---
                    renderFinancials(d.breakdown, d.currency);
                    showSettlement();

                    // --- POPULATE ROADMAP TAB ---
                    renderRoadmap(d.roadmap);

                    // --- POPULATE WORKFLOW UI ---
                    setWorkflowUI(d.workflowStage || 'lead', !!d.finalApproved && d.status === 'completed');

                    // --- POPULATE STUDIO TAB ---
                    const studio = d.studio || {};
                    if (document.getElementById('studio-launch')) renderLaunchChecks(studio);
                    if (document.getElementById('project-costs')) renderProjectCosts(currentProjectData);
                    if (document.getElementById('project-backups')) renderProjectBackups(currentProjectData);
                    renderStudioAccounts(studio.accounts || {});
                    renderHandover(studio.handover || {});
                    renderStudioMaintenance(studio.maintenance);
                    renderStudioSupport(id, currentProjectData, initialSection === 'support' ? initialRecord : '');
                    if (['roadmap', 'studio', 'financials', 'documents', 'timeline'].includes(initialTab)) switchProjectTab(initialTab);
                    if (initialTab === 'roadmap' && ['delivery', 'review'].includes(initialSection)) {
                        const phase = initialSection === 'delivery' ? 'p_deploy' : initialRecord;
                        const heading = projectRoadmapPhases.some(item => item.id === phase) &&
                            document.getElementById(phase + '-title');
                        if (heading && initialSection === 'review') heading.closest('section').querySelector('details').open = true;
                        if (heading) heading.scrollIntoView({ block: 'center' });
                        if (heading) heading.focus({ preventScroll: true });
                    }
                    if (initialTab === 'studio' && initialSection) {
                        if (initialSection === 'handover' && Object.hasOwn(handoverTasks, initialRecord)) {
                            const checkbox = document.getElementById('handover-' + initialRecord);
                            checkbox?.scrollIntoView({ block: 'center' });
                            checkbox?.focus({ preventScroll: true });
                        }
                        let panel;
                        if (['maintenance', 'support'].includes(initialSection))
                            panel = document.getElementById('studio-' + initialSection);
                        if (initialSection === 'service' && studioProviders.some(provider => provider.toLowerCase() === initialRecord))
                            panel = document.getElementById('studio-renewal-' + initialRecord)?.closest('details');
                        if (panel) {
                            panel.open = true;
                            panel.scrollIntoView({ block: 'start' });
                            const editor = initialSection === 'support' && document.getElementById('support-field-title');
                            if (editor) editor.focus();
                            else panel.querySelector('summary')?.focus({ preventScroll: true });
                        }
                    }
                    const assets = studio.assets || {};
                    const setVal = (id, val) => {
                        const el = document.getElementById(id);
                        if (el) el.value = val || '';
                    };
                    const setCheck = (id, val) => {
                        const el = document.getElementById(id);
                        if (el) el.checked = !!val;
                    };
                    // Show legacy fields together without rewriting an untouched brief.
                    const legacyParts = [
                        studio.goals && `Goals: ${studio.goals}`,
                        studio.audience && `Audience: ${studio.audience}`,
                        studio.tone && `Tone: ${studio.tone}`,
                        studio.keywords && `Keywords: ${studio.keywords}`,
                        studio.content && `Content: ${studio.content}`
                    ].filter(Boolean);
                    setVal('studio-brief', [studio.brief, ...legacyParts].filter(Boolean).join('\n\n'));
                    setVal('studio-references', studio.references);
                    setVal('studio-sitemap', studio.sitemap);
                    setVal('studio-notes', studio.notes);
                    setCheck('studio-asset-logo', assets.logo);
                    setCheck('studio-asset-brand', assets.brandbook);
                    setCheck('studio-asset-copy', assets.copy);
                    setCheck('studio-asset-images', assets.images);
                    setCheck('studio-asset-video', assets.video);

                    // --- POPULATE DOCUMENTS TAB ---
                    const quoteBtn = document.getElementById('btn-doc-quote');
                    const contractBtn = document.getElementById('btn-doc-contract');
                    quoteBtn.disabled = contractBtn.disabled = false;
                    const pricingData = {
                        customerName: d.clientName,
                        customerEmail: d.clientEmail,
                        country: d.country || 'TR',
                        siteType: d.siteType,
                        pageCount: d.pageCount,
                        designType: d.designType,
                        deliverySpeed: d.deliverySpeed,
                        maintenanceLevel: d.maintenanceLevel || 'NONE',
                        selectedAddons: d.selectedAddons || [],
                        breakdown: d.breakdown || {}
                    };
                    const payload = btoa(encodeURIComponent(JSON.stringify(pricingData)));

                    const quoteLocalKey = d.documents?.quoteLocalKey;
                    const localQuote = quoteLocalKey ? localStorage.getItem(quoteLocalKey) : null;
                    const quoteReady = !!(d.documents?.quoteReady || d.documents?.quoteGeneratedAt);
                    if (localQuote) {
                        quoteBtn.innerHTML = '<i data-lucide="download" class="w-4 h-4 mr-2 inline"></i> Download Proposal';
                        quoteBtn.className = 'w-full py-3 rounded-lg bg-taurusGold text-black border border-taurusGold/40 hover:bg-white font-bold text-xs uppercase tracking-widest transition-all';
                        quoteBtn.onclick = () => downloadBase64File(localQuote, `Quote_${d.projectNumber || 'Project'}.pdf`);
                    } else if (quoteReady) {
                        quoteBtn.innerHTML = '<i data-lucide="download" class="w-4 h-4 mr-2 inline"></i> Download Proposal';
                        quoteBtn.className = 'w-full py-3 rounded-lg bg-taurusGold text-black border border-taurusGold/40 hover:bg-white font-bold text-xs uppercase tracking-widest transition-all';
                        quoteBtn.onclick = () => generateProjectPDF('quote');
                    } else {
                        quoteBtn.innerHTML = '<i data-lucide="file-text" class="w-4 h-4 mr-2 inline"></i> Generate Proposal PDF';
                        quoteBtn.className = 'w-full py-3 rounded-lg bg-taurusGold/10 text-taurusGold border border-taurusGold/20 hover:bg-taurusGold hover:text-black font-bold text-xs uppercase tracking-widest transition-all';
                        quoteBtn.onclick = () => {
                            if (!pricingData.breakdown || !pricingData.breakdown.finalTotal) {
                                systemAlert('ERROR', 'Missing financial breakdown. Open pricing tool and save quote first.', 'x-circle');
                                return;
                            }
                            enqueuePdfJob({
                                id: `${editingProjectId}-quote-manual`,
                                projectId: editingProjectId,
                                docType: 'quote',
                                request: pricingData,
                                breakdown: pricingData.breakdown,
                                download: true,
                                fileName: `Quote_${d.projectNumber || 'Project'}.pdf`
                            });
                            systemAlert('DOC GENERATION', 'Generating proposal PDF...', 'loader-2');
                        };
                    }

                    const contractLocalKey = d.documents?.contractLocalKey;
                    const localContract = contractLocalKey ? localStorage.getItem(contractLocalKey) : null;
                    const contractReady = !!(d.documents?.contractReady || d.documents?.contractGeneratedAt);
                    if (localContract) {
                        contractBtn.innerHTML = '<i data-lucide="download" class="w-4 h-4 mr-2 inline"></i> Download Contract';
                        contractBtn.className = 'w-full py-3 rounded-lg bg-taurusGold text-black border border-taurusGold/40 hover:bg-white font-bold text-xs uppercase tracking-widest transition-all';
                        contractBtn.onclick = () => downloadBase64File(localContract, `Contract_${d.projectNumber || 'Project'}.pdf`);
                    } else if (contractReady) {
                        contractBtn.innerHTML = '<i data-lucide="download" class="w-4 h-4 mr-2 inline"></i> Download Contract';
                        contractBtn.className = 'w-full py-3 rounded-lg bg-taurusGold text-black border border-taurusGold/40 hover:bg-white font-bold text-xs uppercase tracking-widest transition-all';
                        contractBtn.onclick = () => generateProjectPDF('contract');
                    } else {
                        contractBtn.innerHTML = '<i data-lucide="scroll" class="w-4 h-4 mr-2 inline"></i> Generate Contract PDF';
                        contractBtn.className = 'w-full py-3 rounded-lg bg-taurusGold/10 text-taurusGold border border-taurusGold/20 hover:bg-taurusGold hover:text-black font-bold text-xs uppercase tracking-widest transition-all';
                        contractBtn.onclick = () => {
                            if (!pricingData.breakdown || !pricingData.breakdown.finalTotal) {
                                systemAlert('ERROR', 'Missing financial breakdown. Open pricing tool and save quote first.', 'x-circle');
                                return;
                            }
                            enqueuePdfJob({
                                id: `${editingProjectId}-contract-manual`,
                                projectId: editingProjectId,
                                docType: 'contract',
                                request: pricingData,
                                breakdown: pricingData.breakdown,
                                download: true,
                                fileName: `Contract_${d.projectNumber || 'Project'}.pdf`
                            });
                            systemAlert('DOC GENERATION', 'Generating contract PDF...', 'loader-2');
                        };
                    }

                } catch {
                    if (version !== projectModalVersion) return;
                    dismissProjectModal();
                    systemAlert('PROJECT UNAVAILABLE', 'Could not open this project. Check access and reopen Projects.', 'alert-triangle');
                    return;
                }
            } else {
                currentProjectData = {};
                renderLaunchChecks();
                void setupManualProject(version);
            }
            initialProjectInputs = projectInputValues();
            lucide.createIcons();
        }

        function switchProjectTab(tabId) {
            currentTab = tabId;
            showSettlement();
            if (tabId === 'timeline') renderProjectTimeline(currentProjectData);

            // Hide all content
            document.querySelectorAll('.project-tab-content').forEach(el => el.classList.add('hidden'));
            const tab = document.getElementById('tab-' + tabId);
            tab.classList.remove('hidden');
            tab.parentElement?.scrollTo?.(0, 0);

            // Update buttons
            document.querySelectorAll('.project-tab-btn').forEach(btn => {
                btn.classList.remove('text-taurusGold', 'border-taurusGold', 'bg-white/5');
                btn.classList.add('text-gray-500', 'border-transparent');
            });
            const activeBtn = document.getElementById('tab-btn-' + tabId);
            activeBtn.classList.add('text-taurusGold', 'border-taurusGold', 'bg-white/5');
            activeBtn.classList.remove('text-gray-500', 'border-transparent');
            activeBtn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        }

        function renderFinancials(breakdown, currency = 'TRY') {
            const container = document.getElementById('finance-breakdown-list');
            const totalDisplay = document.getElementById('finance-total-display');
            const currencyDisplay = document.getElementById('finance-currency');
            currencyDisplay.innerText = currency;

            if (!breakdown) {
                container.innerHTML = '<div class="text-center text-gray-500 py-10 italic">No financial data available (Manual Entry).</div>';
                totalDisplay.innerText = '---';
                return;
            }

            const formatMoney = (value) => formatAdminMoney(value, currency);

            let html = `
                <div class="flex justify-between py-2 border-b border-white/5">
                    <span class="text-gray-400">Base Price</span>
                    <span class="text-white font-mono">${formatMoney(breakdown.base)}</span>
                </div>
                <div class="flex justify-between py-2 border-b border-white/5">
                    <span class="text-gray-400">Page Cost</span>
                    <span class="text-white font-mono">${formatMoney(breakdown.pages)}</span>
                </div>
            `;

            // Specific Fields
            const fields = [
                { k: 'design', l: 'Design Premium' },
                { k: 'seo', l: 'SEO Module' },
                { k: 'multiLang', l: 'Multi-Language' },
                { k: 'graphics', l: 'Graphic Suite' },
                { k: 'ux', l: 'UX Optimization' },
                { k: 'crm', l: 'CRM Integration' },
                { k: 'addons', l: 'Extra Add-ons' },
                { k: 'speed', l: 'Urgency Fee' }
            ];

            fields.forEach(f => {
                if (breakdown[f.k] > 0) {
                    html += `
                        <div class="flex justify-between py-2 border-b border-white/5">
                            <span class="text-gray-400">${f.l}</span>
                            <span class="text-white font-mono">${formatMoney(breakdown[f.k])}</span>
                        </div>
                    `;
                }
            });

            // Discount
            if (breakdown.discountAmount > 0) {
                html += `
                    <div class="flex justify-between py-2 border-b border-white/5 bg-red-500/5 px-2 -mx-2 rounded">
                        <span class="text-red-400 font-bold">Discount Applied</span>
                        <span class="text-red-400 font-mono">-${formatMoney(breakdown.discountAmount)}</span>
                    </div>
                `;
            }

            container.innerHTML = html;
            totalDisplay.innerText = formatMoney(breakdown.finalTotal);
        }

        function renderRoadmap(roadmapData) {
            const container = document.getElementById('roadmap-container');
            if (!currentProjectData) {
                container.textContent = 'Save this project before updating its roadmap.';
                return;
            }
            const saved = currentProjectData.studio?.handover || {};
            const remaining = Object.keys(handoverTasks).filter(key => saved[key] !== true).length;
            const reviews = projectReviewQueues(roadmapData);
            const openReviews = reviews.approval + reviews.revisions;
            const delivery = remaining ? remaining + ' handover tasks remaining' : 'Handover checklist complete';
            const deliveryOn = projectDeliveryOn(currentProjectData);
            container.innerHTML = projectRoadmapPhases.map(phase => {
                const state = roadmapData?.[phase.id] || {};
                const status = phaseReviewStatus(state);
                const isDone = state.done === true;
                const actions = Object.keys(phaseReviewTransitions[status]);
                const history = Array.isArray(state.review?.history) ? state.review.history : [];
                const blocked = !isDone && roadmapCompletionBlocked(roadmapData, phase.id);
                const title = phase.id + '-title';
                return `
                    <section aria-labelledby="${title}" class="bg-white/5 border border-white/10 rounded-xl p-4 sm:p-5 space-y-3">
                        <div class="flex flex-wrap gap-3 justify-between items-start">
                            <div>
                                <h4 id="${title}" tabindex="-1" class="text-sm font-bold text-white uppercase tracking-wider">${phase.label}</h4>
                                <p class="text-xs text-gray-400 mt-1">${phase.sub}</p>
                            </div>
                            <button type="button" aria-pressed="${isDone}" ${blocked ? 'disabled' : ''} aria-label="${isDone ? 'Reopen' : 'Complete'} ${phase.label}"
                                data-phase="${phase.id}" data-action="toggle"
                                class="text-xs font-bold border border-taurusGold/30 rounded-lg px-3 py-2 text-taurusGold disabled:opacity-50">
                                ${isDone ? 'Completed · Reopen' : 'Mark complete'}
                            </button>
                        </div>
                        <div class="text-xs text-gray-300">
                            ${status === 'none' ? 'No client review recorded' : phaseReviewLabels[status] + ' · Version ' + escapeAdminText(state.review.version)}
                        </div>
                        ${phase.id === 'p_deploy' ? `
                            <div class="flex flex-wrap gap-2 items-center text-xs text-gray-300">
                                ${deliveryOn ? '<span>Project delivery · ' + escapeAdminText(deliveryOn) + '</span>' : ''}
                                <span>${delivery}${openReviews ? ' · ' + openReviews + ' open client reviews' : ''}</span>
                                <button type="button" data-action="handover" class="text-taurusGold underline">Open handover checklist</button>
                            </div>` : ''}
                        <details class="text-sm text-gray-300">
                            <summary class="cursor-pointer text-taurusGold">${history.length ? 'Client review history (' + history.length + ')' : 'Client review'}</summary>
                            ${history.length ? '<ol class="space-y-2 my-3">' + [...history].reverse().map(entry =>
                                '<li><strong>V' + escapeAdminText(entry.version) + ' · ' +
                                escapeAdminText(phaseReviewLabels[entry.status] || 'Review update') + '</strong> · ' +
                                escapeAdminText(String(entry.at || '').slice(0, 10)) +
                                (entry.note ? '<p class="whitespace-pre-wrap break-words">' + escapeAdminText(entry.note) + '</p>' : '') + '</li>'
                            ).join('') + '</ol>' : ''}
                            <label for="${phase.id}-note" class="block text-xs mt-3 mb-1">Review note (required for revision requests)</label>
                            <textarea id="${phase.id}-note" maxlength="500" rows="2" class="w-full rounded-lg bg-black border border-white/20 p-2 text-white"></textarea>
                            <div class="flex flex-wrap gap-2 mt-2">
                                ${actions.map(action => `<button type="button" data-phase="${phase.id}" data-action="${action}"
                                    class="text-xs border border-white/20 rounded-lg px-3 py-2 hover:border-taurusGold">${phaseReviewActions[action]}</button>`).join('')}
                            </div>
                            <p class="text-xs text-gray-400 mt-2">Internal record only. No message is sent to the client.</p>
                        </details>
                    </section>`;
            }).join('');
            container.onclick = event => {
                const button = event.target.closest('button[data-action]');
                if (!button || !container.contains(button)) return;
                const { phase, action } = button.dataset;
                if (action === 'handover') {
                    switchProjectTab('studio');
                    document.getElementById('handover-access')?.focus();
                } else {
                    saveRoadmapPhase(phase, action, document.getElementById(phase + '-note')?.value || '', button);
                }
            };
        }

        let phaseSaveBusy = false;
        async function saveRoadmapPhase(phaseId, action, note, trigger) {
            if (!editingProjectId || !currentProjectData || phaseSaveBusy) return;
            const projectId = editingProjectId;
            const project = currentProjectData;
            const container = document.getElementById('roadmap-container');
            const expected = phaseReviewFingerprint(project.roadmap?.[phaseId]);
            const at = new Date().toISOString();
            const isCurrent = () => editingProjectId === projectId && currentProjectData === project;
            container.querySelector('[data-roadmap-alert]')?.remove();
            phaseSaveBusy = true;
            trigger.disabled = true;
            container.setAttribute('aria-busy', 'true');
            try {
                const ref = db.collection('projects').doc(projectId);
                const roadmap = await db.runTransaction(async tx => {
                    const snapshot = await tx.get(ref);
                    if (!snapshot.exists || snapshot.data().trashedAt) throw new Error('Project not found.');
                    const { roadmap = {}, status } = snapshot.data();
                    if (status === 'completed' && (action === 'request' ||
                        (action === 'revise' && phaseReviewStatus(roadmap?.[phaseId]) === 'approved'))) {
                        throw new Error('Reopen the project in Overview and save before starting another review.');
                    }
                    const updated = changeRoadmapPhase(roadmap, phaseId, action, note, expected, at);
                    tx.update(ref, { roadmap: updated });
                    return updated;
                });
                if (isCurrent()) {
                    project.roadmap = roadmap;
                    renderRoadmap(roadmap);
                    const section = document.getElementById(phaseId + '-title')?.closest('section');
                    if (action !== 'toggle' && section) {
                        section.querySelector('details').open = true;
                        section.querySelector('summary').focus();
                    } else {
                        section?.querySelector('[data-action="toggle"]')?.focus();
                    }
                }
            } catch (error) {
                if (isCurrent()) {
                    const notice = document.createElement('p');
                    notice.setAttribute('role', 'alert');
                    notice.tabIndex = -1;
                    notice.dataset.roadmapAlert = '';
                    notice.className = 'text-sm text-red-400';
                    const known = /^(This phase |This review |Keep review |Add the |Record approval |Project not found|Reopen the project )/;
                    notice.textContent = known.test(error.message) ? error.message :
                        'Could not confirm the update. Reopen the project before retrying.';
                    container.prepend(notice);
                    notice.focus();
                }
            } finally {
                phaseSaveBusy = false;
                trigger.disabled = false;
                container.removeAttribute('aria-busy');
            }
        }

        function generateProjectPDF(type) {
            if (!editingProjectId || !currentProjectData) {
                systemAlert('ERROR', 'No project selected.', 'x-circle');
                return;
            }

            if (!currentProjectData.breakdown || !currentProjectData.breakdown.finalTotal) {
                systemAlert('ERROR', 'Missing financial breakdown. Open pricing tool and save quote first.', 'x-circle');
                return;
            }

            const { settlement, onboarding, roadmap, supportRequests, expenses, operationLog, trashVersion, trashedAt, ...pdfProject } = currentProjectData;
            const { accounts: privateInfrastructure, maintenance: privateMaintenance, launch, template, notes, ...pdfStudio } = pdfProject.studio || {};
            const request = {
                ...pdfProject,
                studio: pdfStudio,
                customerName: currentProjectData.clientName,
                customerEmail: currentProjectData.clientEmail
            };

            const fileBase = type === 'quote' ? 'Quote' : 'Contract';
            const fileName = `${fileBase}_${currentProjectData.projectNumber || 'Project'}.pdf`;

            enqueuePdfJob({
                id: `${editingProjectId}-${type}-panel`,
                projectId: editingProjectId,
                docType: type,
                request,
                breakdown: currentProjectData.breakdown,
                download: true,
                fileName
            });

            systemAlert('DOC GENERATION', `Generating ${type.toUpperCase()}... Please wait.`, 'loader-2');
        }

        // Helper to extract value from formatted text
        function extractVal(text, key) {
            if (!text) return 'N/A';
            const regex = new RegExp(`• ${key}: (.*)`);
            const match = text.match(regex);
            return match ? match[1].trim() : 'N/A';
        }

        function dismissProjectModal() {
            document.getElementById('project-modal').classList.add('hidden');
            document.body.style.overflow = '';
            resetProjectDetails();
        }

        async function closeProjectModal() {
            const version = projectModalVersion;
            const request = document.getElementById('studio-support')?.requestState?.();
            const payment = document.getElementById('project-settlement')?.dataset;
            const costs = document.getElementById('project-costs')?.dataset;
            if (projectSaveBusy || request === 'busy' || payment?.busy === 'true' || costs?.busy === 'true') return;
            if ((request === 'dirty' || payment?.dirty === 'true' || costs?.dirty === 'true' || projectChangedFields().length) &&
                !await systemConfirm('DISCARD EDITS', 'Close this project and discard unsaved changes?', 'alert-triangle')) return;
            if (version === projectModalVersion) dismissProjectModal();
        }

        // Payment and request editors commit independently of the project form.
        function projectFormReady() {
            if (phaseSaveBusy || projectSaveBusy || !currentProjectData) return false;
            const support = document.getElementById('studio-support');
            const state = support?.requestState?.();
            if (state) {
                switchProjectTab('studio');
                support.open = true;
                document.getElementById('support-save')?.focus();
                if (state === 'dirty') systemAlert('SAVE REQUEST FIRST',
                    'Save the support request or discard its edits before continuing.', 'alert-triangle');
                return false;
            }
            const costs = document.getElementById('project-costs');
            if (costs?.dataset.busy === 'true' || costs?.dataset.dirty === 'true') {
                switchProjectTab('financials');
                costs.querySelector('[data-add-cost]').focus();
                systemAlert('RECORD COST FIRST', 'Record or discard the cost before continuing.', 'alert-triangle');
                return false;
            }
            const payment = document.getElementById('project-settlement');
            if (payment?.dataset.busy === 'true' || payment?.dataset.dirty === 'true') {
                switchProjectTab('financials');
                payment.querySelector('button').focus();
                return false;
            }
            return true;
        }

        function readProjectStudio() {
            let accounts, maintenance;
            try {
                accounts = readStudioAccounts(currentProjectData.studio?.accounts || {});
                maintenance = readStudioMaintenance(currentProjectData.studio?.maintenance);
            } catch (error) {
                if (!error.studioField) throw error;
                switchProjectTab('studio');
                const details = error.studioField.closest('details');
                if (details) details.open = true;
                error.studioField.focus();
                systemAlert(error.studioAlert || 'CHECK INFRASTRUCTURE', error.message, 'alert-triangle');
                return;
            }
            const brief = document.getElementById('studio-brief')?.value || '';
            return {
                ...currentProjectData.studio,
                ...(document.getElementById('studio-launch') ? readLaunchChecks() : {}),
                handover: readHandover(currentProjectData?.studio?.handover),
                accounts,
                ...(maintenance === undefined ? {} : { maintenance }),
                // Only fold legacy fields into the brief when the brief itself was edited.
                ...(brief === initialProjectInputs?.['studio-brief'] ? {} :
                    { brief, goals: '', audience: '', tone: '', keywords: '', content: '' }),
                references: document.getElementById('studio-references')?.value || '',
                sitemap: document.getElementById('studio-sitemap')?.value || '',
                notes: document.getElementById('studio-notes')?.value || '',
                assets: {
                    ...currentProjectData.studio?.assets,
                    logo: document.getElementById('studio-asset-logo')?.checked || false,
                    brandbook: document.getElementById('studio-asset-brand')?.checked || false,
                    copy: document.getElementById('studio-asset-copy')?.checked || false,
                    images: document.getElementById('studio-asset-images')?.checked || false,
                    video: document.getElementById('studio-asset-video')?.checked || false
                }
            };
        }

        // Merge only the sections the operator actually edited with the latest
        // snapshot. A concurrent change to the same field must be reviewed.
        function mergeProjectEdit(original, fresh, patch, changed, at) {
            const conflict = () => { throw Object.assign(new Error('This project changed in another session.'), { code: 'stale-project' }); };
            if ((original.trashVersion || 0) !== (fresh.trashVersion || 0)) conflict();
            const same = (left, right) => {
                if (left === right) return true;
                if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
                if (typeof left.isEqual === 'function') return left.isEqual(right);
                return Object.keys(left).length === Object.keys(right).length &&
                    Object.keys(left).every(key => Object.hasOwn(right, key) && same(left[key], right[key]));
            };
            const check = (before, latest, value) => {
                if (!same(before, latest) && !same(latest, value)) conflict();
            };
            const update = { ...patch };
            for (const key of Object.keys(patch)) {
                if (!['studio', 'lastUpdated', 'timestamp'].includes(key)) check(original[key], fresh[key], patch[key]);
            }
            if ('dueDate' in patch) check(projectDeliveryOn(original), projectDeliveryOn(fresh), patch.dueDate || '');
            if (patch.studio) {
                const before = original.studio || {}, latest = fresh.studio || {};
                const merged = { ...latest };
                const fields = new Set(changed);
                const edited = field => !changed.length || fields.has(field);
                for (const [section, value] of Object.entries(patch.studio)) {
                    if (['accounts', 'assets', 'handover', 'launch'].includes(section)) {
                        for (const [key, next] of Object.entries(value || {})) {
                            let include;
                            if (section === 'accounts') include = !changed.length || changed.some(id =>
                                id.startsWith('studio-') && id.endsWith('-' + key));
                            else if (section === 'assets') include = edited('studio-asset-' + (key === 'brandbook' ? 'brand' : key));
                            else include = edited(section + '-' + key);
                            // Unset launch checks render exactly like unchecked ones.
                            const prior = section === 'launch' ? before.launch?.[key] === true : before[section]?.[key];
                            const current = section === 'launch' ? latest.launch?.[key] === true : latest[section]?.[key];
                            if (!include || same(prior, next)) continue;
                            check(prior, current, next);
                            merged[section] = { ...merged[section], [key]: next };
                        }
                    } else {
                        const include = section === 'maintenance' ? !changed.length || changed.some(id => id.startsWith('maintenance-')) :
                            ['goals','audience','tone','keywords','content'].includes(section) ? edited('studio-brief') : edited('studio-' + section);
                        if (!include || same(before[section], value)) continue;
                        check(before[section], latest[section], value);
                        merged[section] = value;
                    }
                }
                update.studio = merged;
            }
            const type = patch.status === 'completed' ? 'archive' : patch.status && fresh.status === 'completed' ? 'reopen' : 'edit';
            update.operationLog = [...(fresh.operationLog || []), { type, at }].slice(-150);
            return update;
        }

        async function saveProject() {
            if (!projectFormReady()) return;
            const data = readProjectDelivery(currentProjectData);
            if (!data) return;
            const targetId = editingProjectId;
            const fields = projectChangedFields();
            const all = !targetId || !initialProjectInputs;
            // Do not write stale Overview or Studio values when only the deadline changed.
            for (const [id, key] of Object.entries({ 'p-client': 'clientName', 'p-email': 'clientEmail',
                'p-name': 'projectName', 'p-status': 'status', 'p-requests': 'description' })) {
                if (all || fields.includes(id)) data[key] = document.getElementById(id).value;
            }
            if ('projectName' in data) data.name = data.projectName;
            if ('description' in data) data.requests = data.description;
            if (all || fields.some(key => !key.startsWith('p-'))) {
                data.studio = readProjectStudio();
                if (!data.studio) return;
            }
            if (!Object.keys(data).length) return dismissProjectModal();
            data.lastUpdated = data.timestamp = firebase.firestore.FieldValue.serverTimestamp();
            const version = projectModalVersion;
            projectSaveBusy = true;
            try {
                if (targetId) {
                    const original = currentProjectData, at = new Date().toISOString();
                    const saved = await commitProjectPatch(targetId, data, fresh => mergeProjectEdit(original, fresh, data, fields, at));
                    if (!saved) return;
                } else if (!await saveProjectToFirestore({ ...data, manual: true })) return;
                if (version === projectModalVersion) dismissProjectModal();
            } catch (error) {
                if (version !== projectModalVersion) return;
                if (error.code === 'stale-project')
                    systemAlert('PROJECT CHANGED', 'The same details changed in another session. Copy your edits and reopen this project before retrying.', 'alert-triangle');
                else systemAlert('SAVE NOT CONFIRMED', targetId ? 'Reopen this project to check its saved state before retrying.' : error.message, 'alert-triangle');
            } finally {
                projectSaveBusy = false;
            }
        }

        async function deleteProject() {
            if (!editingProjectId || !projectFormReady()) return;
            const id = editingProjectId;
            const version = projectModalVersion;
            const trashVersion = currentProjectData.trashVersion || 0;
            const confirmed = await systemConfirm('MOVE TO TRASH', 'Hide this project and discard unsaved edits? Its history and links will be kept. Any active brief link will be revoked.', 'alert-triangle');
            if (!confirmed || version !== projectModalVersion || id !== editingProjectId) return;
            try {
                await projectOperation('trash', { projectId: id, version: trashVersion });
                if (version === projectModalVersion) dismissProjectModal();
            } catch {
                if (version === projectModalVersion)
                    systemAlert('MOVE NOT CONFIRMED', 'Reopen Projects to check the saved state.', 'alert-triangle');
            }
        }

        let currentProjectFilter = 'active';
        function filterProjects(s) {
            currentProjectFilter = s;
            updateCollectionFilter('projects', s);
            for (const [key, id] of [['active', 'filter-active'], ['completed', 'filter-completed'], ['all', 'filter-all-projects']]) {
                const button = document.getElementById(id);
                if (button) button.className = 'h-full flex-1 justify-center px-3 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all whitespace-nowrap ' +
                    (s === key ? 'bg-taurusGold text-black' : 'text-gray-400 hover:text-white');
            }
            loadProjects();
        }

        // Outside click close
        window.onclick = (e) => {
            if (e.target.id === 'message-modal') closeMessageModal();
            if (e.target.id === 'project-modal') closeProjectModal();
            if (e.target.id === 'session-modal') closeSessionModal();
        }
