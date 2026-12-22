        // ============================================
        // PROJECTS
        // ============================================

        const projectQueues = {
            all: 'All', waiting: 'Awaiting brief', received: 'Received', expired: 'Expired',
            balance: 'Outstanding', unsigned: 'Unsigned', renewal: 'Renewals', ownership: 'Ownership unclear', handover: 'Handover due',
            approval: 'Awaiting approval', revisions: 'Open revisions',
            'maintenance-active': 'Maintenance active', 'maintenance-ending': 'Maintenance ending',
            'maintenance-expired': 'Maintenance expired', 'maintenance-none': 'No maintenance recorded',
            'maintenance-scheduled': 'Maintenance scheduled', 'maintenance-review': 'Maintenance review',
            'support-open': 'Support open', 'support-overdue': 'Support overdue'
        };

        // Renewal inputs are calendar dates. Compare using local days, even across DST.
        function projectFollowUp(data, now) {
            const queues = ['all'];
            const lines = [];
            const invitation = data.onboarding || {};
            if (invitation.status === 'pending') {
                const live = Number.isFinite(invitation.expiresAt) && invitation.expiresAt > now.getTime();
                queues.push(live ? 'waiting' : 'expired');
                lines.push(live ? 'Awaiting brief · expires ' + new Date(invitation.expiresAt).toLocaleDateString('en-GB') : 'Brief link expired');
            } else if (invitation.status === 'submitted') {
                queues.push('received');
                lines.push('Brief received');
            } else if (invitation.status === 'revoked') {
                lines.push('Brief link revoked');
            } else if (data.status !== 'completed') {
                lines.push('No brief link created');
            }

            const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
            const payment = data.settlement;
            if (payment && ['EUR', 'TRY'].includes(payment.currency)) {
                const { balance, balanceLabel, depositLeft, depositLabel } = settlementSummary(payment);
                if (!payment.signedOn) {
                    queues.push('unsigned');
                    lines.push('Signature not recorded');
                }
                if (balance > 0) queues.push('balance');
                if (depositLeft > 0) lines.push(depositLabel);
                const due = Date.parse(payment.dueOn);
                const deadline = !balance || !Number.isFinite(due) ? '' :
                    due < today ? ' · overdue' : due === today ? ' · due today' : ' · due ' + payment.dueOn;
                lines.push(balanceLabel + deadline);
            }
            const renewals = [];
            const responsibilities = [];
            const serviceDelivery = [];
            for (const provider of studioProviders) {
                const account = data.studio?.accounts?.[provider.toLowerCase()] || {};
                const followUp = studioAccountFollowUp(account, now);
                if (followUp.days !== null && followUp.days <= 30)
                    renewals.push({ provider, days: followUp.days });
                if (followUp.responsibility.length) responsibilities.push({ provider, fields: followUp.responsibility });
                if (followUp.deliveryPending) serviceDelivery.push(provider);
            }
            if (renewals.length) {
                queues.push('renewal');
                renewals.sort((a, b) => a.days - b.days);
                const { provider, days } = renewals[0];
                lines.push(provider + ' renewal · ' + studioRenewalLabel(days) + (renewals.length > 1 ? ' (+' + (renewals.length - 1) + ')' : ''));
            }
            if (responsibilities.length) {
                queues.push('ownership');
                const { provider, fields } = responsibilities[0];
                lines.push('Responsibility unclear · ' + provider + ': ' + fields.join(', ') +
                    (responsibilities.length > 1 ? ' (+' + (responsibilities.length - 1) + ')' : ''));
            }

            if (serviceDelivery.length)
                lines.push('Service handover pending · ' + serviceDelivery.join(', '));

            const review = projectReviewQueues(data.roadmap);
            for (const [key, label] of [['approval', 'Awaiting approval'], ['revisions', 'Open revisions']]) {
                if (review[key]) {
                    queues.push(key);
                    lines.push(label + ' · ' + review[key]);
                }
            }
            const tasks = Object.keys(handoverTasks);
            const remaining = tasks.filter(key => data.studio?.handover?.[key] !== true);
            if (!remaining.length) {
                if (review.approval || review.revisions) {
                    queues.push('handover');
                    lines.push('Handover checklist complete · client review open');
                } else {
                    lines.push('Handover complete');
                }
            } else if (remaining.length < tasks.length || data.workflowStage === 'approved' ||
                       data.status === 'completed' || data.roadmap?.p_deploy?.done === true) {
                queues.push('handover');
                const labels = { access: 'Access', billing: 'Billing', delivery: 'Files', signoff: 'Sign-off' };
                lines.push('Handover · ' + remaining.length + ' left · ' + labels[remaining[0]]);
            }
            const maintenance = maintenanceFollowUp(data.studio?.maintenance, now);
            queues.push(maintenance.queue);
            lines.push(maintenance.label);
            const support = projectSupportFollowUp(data, now, maintenance);
            if (support.openCount) {
                queues.push('support-open');
                if (support.overdueCount) queues.push('support-overdue');
                lines.push(support.openCount === 1 && support.top.legacy ? maintenance.supportLabel :
                    'Support · ' + support.openCount + ' open · ' + support.overdueCount + ' overdue');
            }
            return { queues, lines, renewals, serviceDelivery, maintenance, support };
        }

        // Read-only priority derived from the same follow-up queues as the filters.
        function projectNextAction(data, now, followUp = projectFollowUp(data, now)) {
            const { queues, lines } = followUp;
            const action = (label, reason, tab, section) => ({ label, reason, tab, ...(section ? { section } : {}) });
            const maintenance = followUp.maintenance;
            const maintenanceAction = (label, reason = maintenance.label) => action(label, reason, 'studio', 'maintenance');
            const topSupport = followUp.support?.top || (maintenance?.openSupport ?
                { legacy: true, days: maintenance.supportDays, reason: maintenance.supportLabel } : null);
            const supportAction = label => topSupport.legacy ? maintenanceAction(label, topSupport.reason) :
                { ...action(label, topSupport.reason, 'studio', 'support'), requestId: topSupport.id };
            const payment = data.settlement;
            const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
            const due = Date.parse(payment?.dueOn);
            const balance = queues.includes('balance');
            const paymentReason = lines.find(line => line.startsWith('Balance ')) || 'Outstanding balance';
            if (balance && Number.isFinite(due) && due <= today)
                return action(due < today ? 'Review overdue payment' : 'Review payment due today', paymentReason, 'financials');
            const renewalReason = lines.find(line => line.includes(' renewal · ')) || 'Review service renewal';
            const firstRenewal = followUp.renewals?.[0];
            if (queues.includes('renewal') && firstRenewal && firstRenewal.days <= 0)
                return action(firstRenewal.days < 0 ? 'Review overdue service renewal' : 'Review service renewal due today', renewalReason, 'studio');
            if (topSupport && topSupport.days !== null && topSupport.days <= 0)
                return supportAction(topSupport.days < 0 ? 'Review overdue support follow-up' : 'Review support follow-up due today');
            if (topSupport?.priority === 'urgent') return supportAction('Review urgent support request');
            if (queues.includes('revisions'))
                return action('Resolve open revisions', lines.find(line => line.startsWith('Open revisions')), 'roadmap');
            if (queues.includes('approval'))
                return action('Follow up on client approval', lines.find(line => line.startsWith('Awaiting approval')), 'roadmap');
            if (queues.includes('handover'))
                return action('Complete handover checklist', lines.find(line => line.startsWith('Handover')), 'studio');
            if (balance && Number.isFinite(due) && due <= today + 7 * 86400000)
                return action('Review upcoming payment', paymentReason, 'financials');
            if (maintenance?.state === 'expired') return maintenanceAction('Review expired maintenance');
            if (maintenance?.state === 'review') return maintenanceAction('Check maintenance record');
            if (queues.includes('renewal'))
                return action('Review upcoming service renewal', renewalReason, 'studio');
            if (queues.includes('ownership'))
                return action('Clarify service responsibilities', lines.find(line => line.startsWith('Responsibility unclear')), 'studio');
            if (followUp.serviceDelivery?.length)
                return action('Review service handover', lines.find(line => line.startsWith('Service handover pending')), 'studio');
            if (topSupport) return supportAction('Review open support request');
            if (maintenance?.state === 'ending') return maintenanceAction('Review maintenance end date');
            if (maintenance?.needsResponsibility) return maintenanceAction('Clarify maintenance responsibility');
            return null;
        }

        async function openProjectNextAction(card) {
            if (card.dataset.nextSection === 'support')
                await openProjectModal(card.dataset.id, null, 'studio', 'support', card.dataset.nextRequest);
            else if (card.dataset.nextSection === 'maintenance')
                await openProjectModal(card.dataset.id, null, 'studio', 'maintenance');
            else await openProjectModal(card.dataset.id, null, card.dataset.nextTab);
        }

        function projectQueueBar(container) {
            let bar = document.getElementById('project-queues');
            if (bar) return bar;
            document.getElementById('filter-active').textContent = 'Open';
            bar = document.createElement('div');
            bar.id = 'project-queues';
            bar.dataset.agencyFilters = 'follow-up';
            bar.setAttribute('role', 'group');
            bar.setAttribute('aria-label', 'Project follow-up');
            bar.className = 'flex flex-wrap gap-2 mb-4';
            for (const [key, label] of Object.entries(projectQueues)) {
                const button = document.createElement('button');
                button.type = 'button';
                button.dataset.queue = key;
                button.textContent = label;
                if (key === 'renewal') button.title = 'Past renewal dates and the next 30 days';
                if (key === 'maintenance-ending') button.title = 'Recorded maintenance ending today or within 30 days';
                if (key === 'maintenance-active') button.title = 'Recorded active maintenance not ending within 30 days';
                bar.append(button);
            }
            container.before(bar);
            return bar;
        }

        let selectedProjectQueue = 'all';
        let refreshProjects = null;

        function loadProjects() {
            if (!db) return;
            if (projectsUnsubscribe) return refreshProjects?.();
            const container = document.getElementById('projects-grid');
            const bar = projectQueueBar(container);
            let timer;
            bar.onclick = event => {
                const queue = event.target.dataset.queue;
                if (!Object.hasOwn(projectQueues, queue)) return;
                selectedProjectQueue = queue;
                refreshProjects?.();
            };
            const unsubscribe = db.collection('projects').onSnapshot(snapshot => {
                refreshProjects = () => {
                    clearTimeout(timer);
                    const now = new Date();
                    let next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
                    const counts = Object.fromEntries(Object.keys(projectQueues).map(key => [key, 0]));
                    const cards = [];
                    snapshot.forEach(doc => {
                        const data = doc.data();
                        const projectTitle = data.projectName || data.name || 'Untitled';
                        const searchSource = [projectTitle, data.clientName, data.clientEmail, data.projectNumber].join(' ').toLowerCase();
                        if (searchQuery && !searchSource.includes(searchQuery)) return;
                        const status = data.status || 'active';
                        if (currentProjectFilter === 'active' ? !['active', 'pending'].includes(status) :
                            currentProjectFilter !== 'all' && status !== currentProjectFilter) return;
                        const expires = data.onboarding?.expiresAt;
                        if (data.onboarding?.status === 'pending' && Number.isFinite(expires) && expires > now.getTime())
                            next = Math.min(next, expires);
                        const followUp = projectFollowUp(data, now);
                        const { queues, lines } = followUp;
                        const nextAction = projectNextAction(data, now, followUp);
                        for (const key of queues) counts[key]++;
                        if (!queues.includes(selectedProjectQueue)) return;
                        const stage = data.workflowStage || 'lead';
                        const progress = Math.min(100, Math.max(0, Number(data.progress) || 0));
                        const budget = Number(data.budget) || 0;
                        const dueDate = data.dueDate || data.deliveryDate || null;
                        const html = `
                            <div role="button" tabindex="0" data-id="${escapeAdminText(doc.id)}" data-next-tab="${nextAction?.tab || 'overview'}" data-next-section="${nextAction?.section || ''}" data-next-request="${escapeAdminText(nextAction?.requestId || '')}" onclick="openProjectNextAction(this)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click()}" data-agency-card class="group bg-white/5 border border-glassBorder rounded-2xl p-5 hover:border-taurusGold/40 transition-all cursor-pointer active:scale-[0.98]">
                                <div class="flex items-start justify-between gap-3">
                                    <h3 class="min-w-0 flex-1 text-base font-display font-bold text-white group-hover:text-taurusGold transition-colors leading-snug break-words">${highlightMatch(projectTitle, searchQuery)}</h3>
                                    <span class="flex-none px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest ${status !== 'completed' ? 'bg-taurusGold text-black' : 'bg-green-500/20 text-green-400 border border-green-500/30'}">${escapeAdminText(status)}</span>
                                </div>
                                <div class="text-[10px] text-gray-500 uppercase tracking-widest font-bold mt-1 mb-5 truncate">${highlightMatch(data.clientName || 'Private Client', searchQuery)}</div>

                                <div class="flex items-center justify-between text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">
                                    <span>${escapeAdminText(stage)}</span>
                                    <span class="text-taurusGold">${progress}%</span>
                                </div>
                                <div class="h-1.5 rounded-full bg-white/10 overflow-hidden mb-4">
                                    <div class="h-full rounded-full bg-taurusGold transition-all" style="width:${progress}%"></div>
                                </div>

                                <div class="mb-4 rounded-xl border border-white/10 p-3 text-xs">
                                    <p class="text-gray-400 uppercase tracking-wider mb-1">Next action</p>
                                    ${nextAction ? '<p class="font-bold text-taurusGold">' + escapeAdminText(nextAction.label) + '</p><p class="text-gray-300 mt-1">' + escapeAdminText(nextAction.reason) + '</p>' : '<p class="text-gray-400">No priority follow-up</p>'}
                                </div>
                                <div class="space-y-1 mb-4 text-xs text-gray-300">
                                    ${lines.map(line => '<p>' + escapeAdminText(line) + '</p>').join('')}
                                </div>
                                <div class="flex items-center justify-between text-[10px] text-gray-500 font-mono">
                                    <span>${budget ? formatAdminMoney(budget, data.currency || 'TRY') : '—'}</span>
                                    <span>${escapeAdminText(dueDate)}</span>
                                </div>
                            </div>
                        `;
                        cards.push({ html, support: followUp.support?.top });
                    });
                    // Support views are work queues, not just unordered project lists.
                    // Keep the existing order for all other filters.
                    if (['support-open', 'support-overdue'].includes(selectedProjectQueue))
                        cards.sort((a, b) => a.support && b.support ? compareSupportWork(a.support, b.support) : 0);
                    const html = cards.map(card => card.html).join('');
                    for (const button of bar.querySelectorAll('button')) {
                        const key = button.dataset.queue;
                        const selected = key === selectedProjectQueue;
                        button.setAttribute('aria-pressed', String(selected));
                        button.className = 'rounded-lg px-3 py-2 text-xs ' + (selected ? 'bg-taurusGold text-black' : 'text-gray-400');
                        button.textContent = projectQueues[key] + ' · ' + counts[key];
                    }
                    container.innerHTML = html || collectionEmptyState('No matching projects', 'Try another filter or search term.', 'folder');
                    timer = setTimeout(refreshProjects, Math.max(1, next - Date.now()));
                };
                refreshProjects();
            }, () => {
                projectsUnsubscribe?.();
                container.innerHTML = collectionEmptyState('Projects unavailable', 'Reopen Projects to retry.', 'folder');
            });
            projectsUnsubscribe = () => {
                unsubscribe();
                clearTimeout(timer);
                refreshProjects = projectsUnsubscribe = null;
                bar.remove();
                container.replaceChildren();
            };
        }

        let intelUnsubscribe = null;

        function updateVisitorsBulkUI() {
            const count = selectedVisitors.size;
            const total = visibleVisitorIds.length;
            const countEl = document.getElementById('visitors-selected-count');
            const deleteBtn = document.getElementById('visitors-bulk-delete');
            const selectAll = document.getElementById('visitors-select-all');

            if (countEl) countEl.innerText = `${count} Selected`;
            if (deleteBtn) deleteBtn.disabled = count === 0;
            if (selectAll) {
                selectAll.checked = total > 0 && count === total;
                selectAll.indeterminate = count > 0 && count < total;
            }
        }

        function toggleVisitorSelection(id, checked) {
            if (checked) selectedVisitors.add(id);
            else selectedVisitors.delete(id);
            updateVisitorsBulkUI();
        }

        function toggleSelectAllVisitors(checked) {
            if (checked) {
                visibleVisitorIds.forEach(id => selectedVisitors.add(id));
            } else {
                visibleVisitorIds.forEach(id => selectedVisitors.delete(id));
            }
            document.querySelectorAll('.visitor-select-checkbox').forEach(cb => {
                cb.checked = checked;
            });
            updateVisitorsBulkUI();
        }

        async function bulkDeleteVisitors() {
            if (selectedVisitors.size === 0) return;
            const confirmed = await systemConfirm('BULK DELETE', `Delete ${selectedVisitors.size} selected sessions?`, 'trash-2');
            if (!confirmed) return;
            const ids = Array.from(selectedVisitors);
            try {
                const batch = db.batch();
                ids.forEach(id => batch.delete(db.collection('visitors_v1').doc(id)));
                await batch.commit();
                selectedVisitors.clear();
                updateVisitorsBulkUI();
            } catch (e) {
                systemAlert('ERROR', 'Bulk delete failed: ' + e.message, 'x-circle');
            }
        }

        async function loadIntelligence() {
            if (!db) return;
            const container = document.getElementById('visitor-table-body');
            const totalEl = document.getElementById('intel-total-visitors');
            const onlineEl = document.getElementById('intel-online-count');
            const topLocEl = document.getElementById('intel-top-loc');
            const mobileEl = document.getElementById('intel-mobile-pct');
            ensureTaurusGlobe();

            // Prevent multiple listeners
            if (intelUnsubscribe) {
                console.log("🐂 Sync active, maintaining signal connection.");
                ensureTaurusGlobe();
                return;
            }

            // Set loading state
            if (container) container.innerHTML = '<tr><td colspan="8" class="py-12 text-center text-gray-500 animate-pulse font-mono text-xs">ESTABLISHING REAL-TIME SIGNAL...</td></tr>';

            // Real-time listener
            intelUnsubscribe = db.collection('visitors_v1').orderBy('last_seen', 'desc').limit(50)
                .onSnapshot((snapshot) => {
                    console.log("🎯 Intelligence Synced:", snapshot.size, "signals");

                    if (snapshot.empty) {
                        if (container) container.innerHTML = '<tr><td colspan="8" class="py-12 text-center text-gray-600 font-mono text-xs">NO SIGNALS DETECTED YET.</td></tr>';
                        if (totalEl) totalEl.innerText = "0";
                        if (onlineEl) onlineEl.innerText = "0";
                        if (topLocEl) topLocEl.innerText = "N/A";
                        if (mobileEl) mobileEl.innerText = "0%";
                        if (window.TaurusGlobe) window.TaurusGlobe.updateVisitors([]);
                        return;
                    }

                    let html = '';
                    let onlineCount = 0;
                    let mobileCount = 0;
                    let locationMap = {};
                    let globeVisitors = [];
                    visibleVisitorIds = [];

                    snapshot.forEach(doc => {
                        const d = doc.data();
                        const now = Date.now();
                        const lastSeenTime = d.last_seen ? (d.last_seen.toMillis ? d.last_seen.toMillis() : (new Date(d.last_seen).getTime() || Date.now())) : Date.now();

                        // Online Threshold: 3 minutes
                        const isOnline = (now - lastSeenTime) < (180 * 1000);

                        if (isOnline) onlineCount++;
                        if (d.device && d.device.type === 'Mobile') mobileCount++;

                        const loc = (d.location && d.location.city) ? d.location.city : (d.city || 'Unknown');
                        const country = (d.location && d.location.country) ? d.location.country : (d.country || '');
                        if (loc !== 'Unknown') locationMap[loc] = (locationMap[loc] || 0) + 1;

                        const countryCode = d.location && d.location.country_code ? d.location.country_code.toLowerCase() : '';
                        const flagHtml = countryCode ? `<img src="https://flagcdn.com/24x18/${countryCode}.png" class="w-5 rounded shadow-sm opacity-80" alt="${countryCode}" onerror="this.outerHTML='<span class=\'text-[8px] font-bold text-gray-500\'>${countryCode.toUpperCase()}</span>'"/>` : '';

                        const visitorId = doc.id;
                        intelDataMap[visitorId] = d;
                        visibleVisitorIds.push(visitorId);
                        globeVisitors.push({
                            id: visitorId,
                            ...d,
                            isOnline,
                            lastSeenTime
                        });
                        const checkedAttr = selectedVisitors.has(visitorId) ? 'checked' : '';

                        html += `
                            <tr class="border-b border-white/5 hover:bg-white/5 transition-all cursor-pointer" onclick="openSessionModal('${visitorId}')">
                                <td class="p-4 align-middle text-center" onclick="event.stopPropagation()">
                                    <input type="checkbox" class="visitor-select-checkbox accent-[#FFD700]" ${checkedAttr}
                                        onchange="toggleVisitorSelection('${visitorId}', this.checked)">
                                </td>
                                <td class="p-4 align-middle">
                                    ${isOnline
                                ? '<div class="flex items-center gap-2"><div class="w-2 h-2 rounded-full bg-green-500 animate-pulse shadow-[0_0_10px_#22c55e]"></div><span class="text-green-500 text-[10px] font-bold uppercase tracking-wider">ONLINE</span></div>'
                                : '<div class="flex items-center gap-2"><div class="w-2 h-2 rounded-full bg-gray-600"></div><span class="text-gray-500 text-[10px] font-bold uppercase tracking-wider">OFFLINE</span></div>'}
                                </td>
                                <td class="p-4 align-middle">
                                    <div class="flex items-center gap-3">
                                        ${flagHtml}
                                        <div class="flex flex-col">
                                            <span class="text-white text-xs font-bold">${loc}</span>
                                            <span class="text-[10px] text-gray-500 uppercase">${country}</span>
                                        </div>
                                    </div>
                                </td>
                                <td class="p-4 align-middle text-xs text-taurusGold/80 font-mono tracking-tight">${d.location?.isp || d.org || 'Unknown Net'}</td>
                                <td class="p-4 align-middle text-xs text-gray-500 font-mono tracking-tight">${d.ip_masked || d.ip || '---'}</td>
                                <td class="p-4 align-middle text-xs text-gray-300">
                                    <div class="flex flex-col gap-1">
                                        <div class="flex items-center gap-2">
                                            <i data-lucide="${d.device?.type === 'Mobile' ? 'smartphone' : (d.device?.type === 'Tablet' ? 'tablet' : 'monitor')}" class="w-3 h-3 opacity-60"></i>
                                            <span class="font-bold">${d.device?.model || d.device?.type || 'Unknown'}</span>
                                        </div>
                                        <div class="text-[10px] text-gray-500 flex items-center gap-3 uppercase">
                                            <span>🌐 ${d.browser || 'Unknown'}</span>
                                            <span>💿 ${d.device?.os || d.device?.platform || 'Unknown OS'}</span>
                                        </div>
                                    </div>
                                </td>
                                <td class="p-4 align-middle text-xs text-gray-400 font-mono text-center">${d.history ? d.history.length : 1}</td>
                                <td class="p-4 align-middle text-right">
                                    <div class="flex flex-col items-end gap-1">
                                        <span class="text-[10px] text-gray-600 font-mono tracking-tighter">${new Date(lastSeenTime).toLocaleString('tr-TR')}</span>
                                        <div class="flex items-center gap-1 mt-1" onclick="event.stopPropagation()">
                                            <button onclick="sendRemoteCommand('${visitorId}', 'alarm')" title="Trigger Alarm" class="p-2 rounded-md bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white transition-all"><i data-lucide="bell" class="w-4 h-4"></i></button>
                                            <button onclick="sendFreeze('${visitorId}')" title="Freeze + Message" class="p-2 rounded-md bg-cyan-500/10 text-cyan-400 hover:bg-cyan-500 hover:text-white transition-all"><i data-lucide="snowflake" class="w-4 h-4"></i></button>
                                            <button onclick="sendRemoteCommand('${visitorId}', 'block')" title="Block Visitor" class="p-2 rounded-md bg-white/10 text-gray-400 hover:bg-white hover:text-black transition-all"><i data-lucide="shield-alert" class="w-4 h-4"></i></button>
                                            <button onclick="sendRemoteCommand('${visitorId}', 'clear')" title="Unblock" class="p-2 rounded-md bg-green-500/10 text-green-500 hover:bg-green-500 hover:text-white transition-all"><i data-lucide="check-circle" class="w-4 h-4"></i></button>
                                            <button onclick="deleteSession('${visitorId}')" title="Delete Session" class="p-2 rounded-md bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white transition-all border border-red-500/20"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
                                        </div>
                                    </div>
                                </td>
                            </tr>
                        `;
                    });

                    if (container) container.innerHTML = html;
                    lucide.createIcons();
                    if (window.TaurusGlobe) window.TaurusGlobe.updateVisitors(globeVisitors);

                    // Update Global Stats
                    if (totalEl) totalEl.innerText = snapshot.size + (snapshot.size === 50 ? '+' : '');
                    if (onlineEl) onlineEl.innerText = onlineCount;
                    if (mobileEl) mobileEl.innerText = snapshot.size > 0 ? Math.round((mobileCount / snapshot.size) * 100) + '%' : '0%';

                    // Top Location logic
                    let topLoc = 'N/A';
                    let maxLoc = 0;
                    for (const [location, count] of Object.entries(locationMap)) {
                        if (count > maxLoc) {
                            maxLoc = count;
                            topLoc = location;
                        }
                    }
                    if (topLocEl) topLocEl.innerText = topLoc;

                    pruneSelection(selectedVisitors, visibleVisitorIds);
                    updateVisitorsBulkUI();
                }, (error) => {
                    console.error("🎯 Logic Sync Error:", error);
                    if (container) container.innerHTML = `<tr><td colspan="8" class="py-12 text-center text-red-500 font-mono text-xs">ENCRYPTION ERROR: ${error.message}</td></tr>`;
                });
        }
