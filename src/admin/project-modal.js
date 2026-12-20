        // --- ADVANCED PROJECT MODAL LOGIC ---
        let currentProjectData = null; // Store for PDF generation
        let currentTab = 'overview';


        // Project infrastructure metadata only. Never collect provider credentials.
        const studioProviders = ['Domain', 'GitHub', 'Vercel', 'Netlify', 'Cloudflare', 'Database', 'Email', 'Analytics'];
        function renderStudioAccounts(accounts = {}) {
            const brief = document.getElementById('studio-brief');
            if (!brief) return;
            let panel = document.getElementById('studio-accounts');
            if (!panel) {
                panel = document.createElement('section');
                panel.id = 'studio-accounts';
                panel.className = 'space-y-4';
                brief.parentElement.after(panel);
            }
            panel.replaceChildren();
            const title = document.createElement('h4');
            title.className = 'text-taurusGold text-xs font-bold uppercase tracking-widest';
            title.textContent = 'Infrastructure & ownership';
            const hint = document.createElement('p');
            hint.className = 'text-xs text-gray-400';
            hint.textContent = 'Record ownership and renewal dates only. Never enter passwords, API keys or recovery codes. Save the project to keep changes.';
            panel.append(title, hint);
            for (const provider of studioProviders) {
                const key = provider.toLowerCase();
                const record = accounts[key] || {};
                const row = document.createElement('div');
                row.className = 'grid grid-cols-1 sm:grid-cols-3 gap-3 border border-white/10 rounded-xl p-3';
                const field = (caption, control) => {
                    const label = document.createElement('label');
                    label.className = 'flex flex-col gap-2 text-xs text-gray-400';
                    label.textContent = caption;
                    control.className = 'w-full min-w-0 bg-black/30 border border-white/10 rounded-lg p-2 text-sm text-gray-200';
                    label.append(control);
                    row.append(label);
                };
                const owner = document.createElement('select');
                owner.id = 'studio-owner-' + key;
                for (const [value, label] of [['', 'Not recorded'], ['client', 'Client'], ['studio', 'Studio'], ['third-party', 'Third party'], ['not-applicable', 'Not applicable']]) {
                    const option = document.createElement('option');
                    option.value = value;
                    option.textContent = label;
                    owner.append(option);
                }
                owner.value = record.owner || '';
                field(provider + ' owner', owner);
                const reference = document.createElement('input');
                reference.id = 'studio-reference-' + key;
                reference.type = 'text';
                reference.maxLength = 200;
                reference.placeholder = 'Project or account name';
                reference.value = record.reference || '';
                field(provider + ' reference', reference);
                const renewal = document.createElement('input');
                renewal.id = 'studio-renewal-' + key;
                renewal.type = 'date';
                renewal.value = record.renewal || '';
                field(provider + ' renewal', renewal);
                panel.append(row);
            }
        }

        function readStudioAccounts(previous = {}) {
            const accounts = { ...previous };
            for (const provider of studioProviders) {
                const key = provider.toLowerCase();
                const owner = document.getElementById('studio-owner-' + key);
                if (!owner) continue;
                accounts[key] = {
                    ...(previous[key] || {}),
                    owner: owner.value,
                    reference: document.getElementById('studio-reference-' + key).value.trim().slice(0, 200),
                    renewal: document.getElementById('studio-renewal-' + key).value
                };
            }
            return accounts;
        }

        async function openProjectModal(id = null, providedDocs = null, initialTab = 'overview') {
            document.getElementById('project-settlement')?.remove();
            clearProjectInvitation();
            document.getElementById('p-source').textContent = '';
            const version = projectModalVersion;
            currentProjectData = null;
            renderRoadmap();
            renderStudioAccounts();
            renderHandover();
            editingProjectId = id;
            pricingContextProjectId = id || null;
            const modal = document.getElementById('project-modal');
            modal.classList.remove('hidden');
            document.body.style.overflow = 'hidden';

            // Reset UI
            document.getElementById('project-form').reset();
            switchProjectTab('overview');
            document.getElementById('finance-breakdown-list').innerHTML = '<div class="text-center text-gray-500 py-10 italic">No financial data available.</div>';
            document.getElementById('finance-total-display').innerText = '---';

            if (id) {
                try {
                    const doc = await db.collection('projects').doc(id).get();
                    if (version !== projectModalVersion || !doc.exists) return; // Should handle error
                    const d = doc.data();

                    // --- RACE CONDITION FIX ---
                    // If we just uploaded docs, Firestore reads might be stale. Use providedDocs override.
                    if (providedDocs) {
                        d.documents = { ...(d.documents || {}), ...providedDocs };
                    }

                    currentProjectData = { id, ...d }; // Store Globally
                    pricingContextMessageId = d.messageId || d.sourceMessageId || null;

                    renderProjectInvitation(id, d.onboarding || {});
                    const source = document.getElementById('p-source');
                    if (pricingContextMessageId) source.textContent = ['Message ' + pricingContextMessageId, d.source].filter(Boolean).join(' · ');
                    else if (d.quoteId) source.textContent = 'Proposal ' + d.quoteId;
                    // --- POPULATE HEADER ---
                    document.getElementById('p-header-id').innerText = '#' + (d.projectNumber || 'UNK');
                    document.getElementById('p-header-date').innerText = d.createdAt?.toDate().toISOString().split('T')[0] || new Date().toISOString().split('T')[0];
                    document.getElementById('p-modal-title').innerText = (d.projectName || d.name || 'PROJECT').toUpperCase();

                    // --- POPULATE OVERVIEW TAB ---
                    document.getElementById('p-client').value = d.clientName || '';
                    document.getElementById('p-email').value = d.clientEmail || '';
                    document.getElementById('p-name').value = d.projectName || d.name || '';
                    document.getElementById('p-status').value = d.status || 'active';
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
                    renderStudioAccounts(studio.accounts || {});
                    renderHandover(studio.handover || {});
                    if (['roadmap', 'studio', 'financials'].includes(initialTab)) switchProjectTab(initialTab);
                    const assets = studio.assets || {};
                    const setVal = (id, val) => {
                        const el = document.getElementById(id);
                        if (el) el.value = val || '';
                    };
                    const setCheck = (id, val) => {
                        const el = document.getElementById(id);
                        if (el) el.checked = !!val;
                    };
                    // Fold legacy studio fields into the single Brief box; saving
                    // migrates them there permanently.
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

                } catch (e) {
                    console.error("Error opening project modal:", e);
                }
            } else {
                // New Project Mode
                currentProjectData = {};
                pricingContextProjectId = null;
                pricingContextMessageId = null;
                document.getElementById('p-modal-title').innerText = "NEW PROJECT";
                document.getElementById('p-header-id').innerText = "#NEW";
                document.getElementById('p-delete-btn').classList.add('hidden');
                document.getElementById('p-tech-specs').classList.add('hidden');
                setWorkflowUI('lead', false);
                const resetIds = [
                    'studio-brief',
                    'studio-goals',
                    'studio-audience',
                    'studio-tone',
                    'studio-keywords',
                    'studio-references',
                    'studio-sitemap',
                    'studio-content',
                    'studio-notes'
                ];
                resetIds.forEach(id => {
                    const el = document.getElementById(id);
                    if (el) el.value = '';
                });
                ['studio-asset-logo', 'studio-asset-brand', 'studio-asset-copy', 'studio-asset-images', 'studio-asset-video']
                    .forEach(id => {
                        const el = document.getElementById(id);
                        if (el) el.checked = false;
                    });
            }
            lucide.createIcons();
        }

        function switchProjectTab(tabId) {
            currentTab = tabId;
            showSettlement();

            // Hide all content
            document.querySelectorAll('.project-tab-content').forEach(el => el.classList.add('hidden'));
            document.getElementById('tab-' + tabId).classList.remove('hidden');

            // Update buttons
            document.querySelectorAll('.project-tab-btn').forEach(btn => {
                btn.classList.remove('text-taurusGold', 'border-taurusGold', 'bg-white/5');
                btn.classList.add('text-gray-500', 'border-transparent');
            });
            const activeBtn = document.getElementById('tab-btn-' + tabId);
            activeBtn.classList.add('text-taurusGold', 'border-taurusGold', 'bg-white/5');
            activeBtn.classList.remove('text-gray-500', 'border-transparent');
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
                                <h4 id="${title}" class="text-sm font-bold text-white uppercase tracking-wider">${phase.label}</h4>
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
                    if (!snapshot.exists) throw new Error('Project not found.');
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

            const { settlement, onboarding, roadmap, ...pdfProject } = currentProjectData;
            const request = {
                ...pdfProject,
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

        function closeProjectModal() {
            document.getElementById('project-settlement')?.remove();
            clearProjectInvitation();
            editingProjectId = null; // Reset to avoid stale state
            document.getElementById('project-modal').classList.add('hidden');
            document.body.style.overflow = '';
        }

        async function saveProject() {
            if (phaseSaveBusy || !currentProjectData) return;
            const payment = document.getElementById('project-settlement');
            if (payment?.dataset.busy === 'true' || payment?.dataset.dirty === 'true') {
                switchProjectTab('financials');
                payment.querySelector('button').focus();
                return;
            }
            // Spread the loaded studio first so legacy fields (goals, audience,
            // tone, keywords, content) survive even though the simplified Brief
            // tab no longer edits them.
            const studio = {
                ...((currentProjectData && currentProjectData.studio) || {}),
                handover: readHandover(currentProjectData?.studio?.handover),
                accounts: readStudioAccounts(currentProjectData?.studio?.accounts || {}),
                brief: document.getElementById('studio-brief')?.value || '',
                references: document.getElementById('studio-references')?.value || '',
                sitemap: document.getElementById('studio-sitemap')?.value || '',
                notes: document.getElementById('studio-notes')?.value || '',
                // migrated into brief on load; cleared so they don't duplicate
                goals: '', audience: '', tone: '', keywords: '', content: '',
                assets: {
                    logo: document.getElementById('studio-asset-logo')?.checked || false,
                    brandbook: document.getElementById('studio-asset-brand')?.checked || false,
                    copy: document.getElementById('studio-asset-copy')?.checked || false,
                    images: document.getElementById('studio-asset-images')?.checked || false,
                    video: document.getElementById('studio-asset-video')?.checked || false
                }
            };

            const data = {
                clientName: document.getElementById('p-client').value,
                clientEmail: document.getElementById('p-email').value,
                projectName: document.getElementById('p-name').value,
                name: document.getElementById('p-name').value,
                status: document.getElementById('p-status').value,
                done: document.getElementById('p-done')?.value || '',
                todo: document.getElementById('p-todo')?.value || '',
                requests: document.getElementById('p-requests').value,
                description: document.getElementById('p-requests').value,
                studio: studio,
                lastUpdated: firebase.firestore.FieldValue.serverTimestamp(),
                timestamp: firebase.firestore.FieldValue.serverTimestamp()
            };
            const targetId = editingProjectId || pricingContextProjectId;
            if (targetId && data.status === 'completed') {
                if (!await saveCompletedProject(targetId, data)) return;
            } else if (targetId) {
                await db.collection('projects').doc(targetId).update(data);
            } else {
                await saveProjectToFirestore(data);
            }
            closeProjectModal();
        }

        async function deleteProject() {
            if (!editingProjectId) return;
            const confirmed = await systemConfirm('DELETE PROJECT', 'Are you sure you want to delete this project? All of its data will be removed.', 'alert-triangle');
            if (confirmed) {
                await db.collection('projects').doc(editingProjectId).delete();
                closeProjectModal();
            }
        }

        let currentProjectFilter = 'active';
        function filterProjects(s) {
            currentProjectFilter = s;
            updateCollectionFilter('projects', s);
            document.getElementById('filter-active').className = s === 'active' ? 'h-full flex-1 justify-center px-6 rounded-lg text-[10px] font-black uppercase tracking-widest bg-taurusGold text-black transition-all whitespace-nowrap' : 'h-full flex-1 justify-center px-6 rounded-lg text-[10px] font-black uppercase tracking-widest text-gray-400 hover:text-white transition-all whitespace-nowrap';
            document.getElementById('filter-completed').className = s === 'completed' ? 'h-full flex-1 justify-center px-6 rounded-lg text-[10px] font-black uppercase tracking-widest bg-taurusGold text-black transition-all whitespace-nowrap' : 'h-full flex-1 justify-center px-6 rounded-lg text-[10px] font-black uppercase tracking-widest text-gray-400 hover:text-white transition-all whitespace-nowrap';
            loadProjects();
        }

        // Outside click close
        window.onclick = (e) => {
            if (e.target.id === 'message-modal') closeMessageModal();
            if (e.target.id === 'project-modal') closeProjectModal();
            if (e.target.id === 'session-modal') closeSessionModal();
        }
