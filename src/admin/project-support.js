        // Project-scoped support work; separate from studio maintenance, pricing and handover.
        // Saving a ticket updates only supportRequests on the existing admin-only project document.
        const supportPriorities = [['urgent', 'Urgent'], ['high', 'High'], ['normal', 'Normal'], ['low', 'Low']];
        const supportCategories = [['bug', 'Bug / incident'], ['content', 'Content'], ['design', 'Design'],
            ['infrastructure', 'Infrastructure'], ['security', 'Security'], ['access', 'Access'],
            ['maintenance', 'Maintenance'], ['other', 'Other']];
        const supportStatuses = [['open', 'Open'], ['in-progress', 'In progress'], ['waiting', 'Waiting'], ['resolved', 'Resolved']];
        const supportFields = {
            title: 'Title', category: 'Category', priority: 'Priority', responsible: 'Responsible party',
            assignee: 'Assignee', followUpOn: 'Follow-up date', status: 'Status', description: 'Request',
            nextAction: 'Next action', resolutionNote: 'Resolution note'
        };
        const supportOpenStatuses = ['open', 'in-progress', 'waiting'];
        const supportIdValid = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id) &&
            !['__proto__', 'constructor', 'prototype'].includes(id);
        const supportLabel = (options, value) => options.find(([key]) => key === value)?.[1] || 'Not recorded';

        function supportEntries(records) {
            if (!records || typeof records !== 'object' || Array.isArray(records)) return [];
            return Object.entries(records).filter(([id, record]) => supportIdValid(id) && record && typeof record === 'object' && !Array.isArray(record));
        }

        function supportDateDays(date, now) {
            const day = studioCalendarDay(date);
            return day === null ? null : (day - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000;
        }

        function supportRank(item) {
            return item.days !== null && item.days < 0 ? 0 : item.days === 0 ? 1 : item.priority === 'urgent' ? 2 : 3;
        }

        function compareSupportWork(a, b) {
            const priority = item => { const rank = supportPriorities.findIndex(([key]) => key === item.priority); return rank < 0 ? 2 : rank; };
            return supportRank(a) - supportRank(b) || priority(a) - priority(b) ||
                (a.days ?? Infinity) - (b.days ?? Infinity) ||
                String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id.localeCompare(b.id);
        }

        function supportTicketReason(record, days) {
            const deadline = record.status === 'resolved' ? 'Closed' : days === null ? 'No follow-up date' : days < 0 ? -days + 'd overdue' :
                days === 0 ? 'Follow-up today' : 'Follow-up ' + record.followUpOn;
            return [supportLabel(supportPriorities, record.priority), supportLabel(supportCategories, record.category),
                supportLabel(supportStatuses, record.status), deadline].join(' · ');
        }

        function projectSupportFollowUp(data, now, maintenance = maintenanceFollowUp(data.studio?.maintenance, now)) {
            const work = supportEntries(data.supportRequests)
                .filter(([, record]) => supportOpenStatuses.includes(record.status))
                .map(([id, record]) => {
                    const days = supportDateDays(record.followUpOn, now);
                    return { id, priority: record.priority, days, createdAt: record.createdAt,
                        reason: supportTicketReason(record, days), legacy: false };
                });
            // The previous editable maintenance follow-up remains its own item. Never
            // copy it into a new ticket, invent its history, or count it twice.
            if (maintenance.openSupport) work.push({ id: 'legacy', legacy: true, priority: 'normal',
                days: maintenance.supportDays, reason: maintenance.supportLabel });
            work.sort(compareSupportWork);
            return { openCount: work.length, overdueCount: work.filter(item => item.days !== null && item.days < 0).length,
                top: work[0] || null, work };
        }

        function normalizeSupportInput(input, previous) {
            const invalid = (field, message) => { const error = new Error(message); error.supportField = field; throw error; };
            const note = (field, limit, required = false) => {
                if (typeof input[field] !== 'string') invalid(field, 'Enter a valid ' + supportFields[field].toLowerCase() + '.');
                const value = input[field].trim();
                if (required && !value) invalid(field, 'Enter a request title.');
                if (value.length > limit) invalid(field, 'Keep ' + supportFields[field].toLowerCase() + ' within ' + limit + ' characters.');
                return value;
            };
            const option = (field, options) => {
                if (!options.some(([value]) => value === input[field])) invalid(field, 'Choose a valid ' + supportFields[field].toLowerCase() + '.');
                return input[field];
            };
            const status = option('status', supportStatuses);
            if (!previous && status !== 'open') invalid('status', 'New requests must start open.');
            if (previous?.status === 'resolved' && !['resolved', 'open'].includes(status))
                invalid('status', 'Reopen a resolved request before moving it into progress or waiting.');
            if (typeof input.followUpOn !== 'string' || (input.followUpOn && studioCalendarDay(input.followUpOn) === null))
                invalid('followUpOn', 'Enter a valid calendar date.');
            const resolutionNote = status === 'resolved' ? note('resolutionNote', 500) : '';
            if (status === 'resolved' && !resolutionNote) invalid('resolutionNote', 'Add a resolution note before resolving this request.');
            return { title: note('title', 120, true), category: option('category', supportCategories),
                priority: option('priority', supportPriorities), responsible: option('responsible', studioParties),
                assignee: note('assignee', 80), followUpOn: input.followUpOn, status,
                description: note('description', 500), nextAction: note('nextAction', 500), resolutionNote };
        }

        function changeSupportRequests(records, id, expectedVersion, input, at) {
            if (!supportIdValid(id) || !Number.isInteger(expectedVersion) || expectedVersion < 0)
                throw new Error('Invalid support request reference.');
            if (records != null && (typeof records !== 'object' || Array.isArray(records)))
                throw new Error('Support records need review before saving.');
            const exists = records && Object.hasOwn(records, id);
            const previous = exists ? records[id] : null;
            if (exists && (!previous || !Number.isInteger(previous.version) || previous.version < 1 || !Array.isArray(previous.history)))
                throw new Error('Support history needs review before saving.');
            if (!previous && expectedVersion !== 0) throw new Error('This request no longer exists. Reopen the project.');
            const draft = normalizeSupportInput(input, previous);
            // An acknowledged or retried identical save is a no-op, including a
            // create retry with the same stable request ID after a lost response.
            if (previous && Object.keys(supportFields).every(key => previous[key] === draft[key]))
                return { records, record: previous, changed: false };
            if (previous && previous.version !== expectedVersion)
                throw new Error('This request changed in another tab. Reopen the project before retrying.');
            const changes = {};
            for (const key of Object.keys(supportFields)) {
                if (previous ? previous[key] !== draft[key] : draft[key] !== '')
                    changes[key] = { from: previous?.[key] ?? '', to: draft[key] };
            }
            const type = !previous ? 'created' : previous.status === 'resolved' && draft.status === 'open' ? 'reopened' :
                previous.status !== 'resolved' && draft.status === 'resolved' ? 'resolved' : 'updated';
            const record = { ...previous, ...draft, version: (previous?.version || 0) + 1,
                createdAt: previous?.createdAt || at, updatedAt: at,
                resolvedAt: draft.status === 'resolved' ? (previous?.status === 'resolved' ? previous.resolvedAt || at : at) : null,
                history: [...(previous?.history || []), { type, at, changes }] };
            const next = { ...(records || {}), [id]: record };
            // Firestore project documents have a size limit. Never silently prune
            // history; reject new growth before the support map becomes too large.
            if (JSON.stringify(next).length > 120000)
                throw new Error('Support history has reached the project storage limit. No history was removed.');
            return { records: next, record, changed: true };
        }

        async function saveProjectSupportRequest(projectId, id, expectedVersion, input) {
            if (typeof projectId !== 'string' || !projectId || projectId.includes('/'))
                throw new Error('Select a saved project first.');
            const ref = db.collection('projects').doc(projectId);
            const at = new Date().toISOString();
            return db.runTransaction(async tx => {
                const snapshot = await tx.get(ref);
                if (!snapshot.exists || snapshot.data().trashedAt) throw new Error('Project not found.');
                const result = changeSupportRequests(snapshot.data().supportRequests, id, expectedVersion, input, at);
                if (result.changed) tx.update(ref, { supportRequests: result.records });
                return result;
            });
        }

        function renderStudioSupport(projectId = null, data = {}, selectedId = '') {
            const maintenancePanel = document.getElementById('studio-maintenance');
            if (!maintenancePanel) return;
            let panel = document.getElementById('studio-support');
            if (!panel) {
                panel = document.createElement('details');
                panel.id = 'studio-support';
                panel.className = 'border border-white/10 rounded-xl p-3 space-y-4';
                maintenancePanel.after(panel);
            }
            panel.replaceChildren();
            panel.requestState = null;
            panel.open = !!selectedId;
            const make = (tag, content, classes = '') => {
                const el = document.createElement(tag); el.textContent = content; el.className = classes; return el;
            };
            const followUp = projectSupportFollowUp(data, new Date());
            const summary = make('summary', 'Support requests · ' + followUp.openCount + ' open · ' + followUp.overdueCount + ' overdue',
                'cursor-pointer text-sm font-bold text-taurusGold break-words');
            panel.append(summary, make('p', 'Internal work queue. No notification or payment is sent. Save each request separately; do not enter credentials or sensitive customer details.', 'text-xs text-gray-400'));
            if (!projectId) {
                panel.append(make('p', 'Save the project before creating support requests.', 'text-xs text-gray-400'));
                return;
            }
            const version = projectModalVersion;
            const loaded = currentProjectData;
            const isCurrent = () => version === projectModalVersion && editingProjectId === projectId && currentProjectData === loaded;
            const button = (label, handler) => {
                const el = make('button', label, 'px-3 py-2 text-xs rounded-lg border border-white/10 text-taurusGold hover:bg-white/5');
                el.type = 'button'; el.onclick = handler; return el;
            };
            const legacy = data.studio?.maintenance;
            if (legacy && (legacy.supportStatus || legacy.supportRequest || legacy.supportNextAction || legacy.supportDueOn)) {
                const box = make('div', '', 'border border-white/10 rounded-lg p-3 space-y-2 min-w-0');
                box.append(make('h5', 'Existing maintenance follow-up (legacy)', 'text-xs font-bold text-gray-300'),
                    make('p', [supportLabel(maintenanceSupportStatuses, legacy.supportStatus), legacy.supportDueOn].filter(Boolean).join(' · '), 'text-xs text-gray-400'),
                    make('p', legacy.supportRequest || 'No request description', 'text-sm text-gray-200 break-words whitespace-pre-wrap'),
                    make('p', legacy.supportNextAction || '', 'text-xs text-gray-400 break-words whitespace-pre-wrap'),
                    button('Open maintenance follow-up', () => {
                        maintenancePanel.open = true;
                        maintenancePanel.scrollIntoView({ block: 'start' });
                        maintenancePanel.querySelector('summary')?.focus({ preventScroll: true });
                    }));
                panel.append(box);
            }
            const list = make('div', '', 'space-y-2');
            const editor = make('div', '', 'space-y-3');
            const saved = supportEntries(data.supportRequests);
            const now = new Date();
            const sorted = saved.sort(([idA, a], [idB, b]) => {
                const resolved = Number(a.status === 'resolved') - Number(b.status === 'resolved');
                return resolved || compareSupportWork({ id: idA, priority: a.priority, days: supportDateDays(a.followUpOn, now), createdAt: a.createdAt },
                    { id: idB, priority: b.priority, days: supportDateDays(b.followUpOn, now), createdAt: b.createdAt });
            });
            let saving = false, editorDirty = () => false, switching = false;
            panel.requestState = () => {
                if (!isCurrent()) return '';
                if (saving || switching) return 'busy';
                return editorDirty() ? 'dirty' : '';
            };
            const navigation = [];
            const chooseEditor = async (id, record) => {
                if (saving || switching || !isCurrent()) return;
                switching = true;
                try {
                    if (editorDirty() && !await systemConfirm('DISCARD REQUEST EDITS',
                        'Discard unsaved edits to this support request?', 'alert-triangle')) return;
                    if (saving || !isCurrent()) return;
                    showEditor(id, record);
                } finally { switching = false; }
            };
            const newButton = button('New support request', () => chooseEditor(crypto.randomUUID(), null));
            navigation.push(newButton);
            panel.append(newButton);
            for (const [id, record] of sorted) {
                const entry = button(record.title || 'Untitled request', () => chooseEditor(id, record));
                entry.className += ' w-full text-left min-w-0 break-words';
                entry.append(make('span', supportTicketReason(record, supportDateDays(record.followUpOn, now)), 'block mt-1 text-xs text-gray-400 break-words'));
                navigation.push(entry);
                list.append(entry);
            }
            if (!saved.length) list.append(make('p', 'No individual support requests recorded.', 'text-xs text-gray-400'));
            panel.append(list, editor);

            function showEditor(id, record) {
                editor.replaceChildren();
                editor.append(make('h5', record ? 'Support request · ' + id.slice(0, 8) : 'New support request', 'text-sm font-bold text-gray-200'));
                const fields = make('div', '', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
                const controls = {};
                const field = (name, control) => {
                    const label = make('label', supportFields[name], 'flex flex-col gap-2 min-w-0 text-xs text-gray-400');
                    control.id = 'support-field-' + name;
                    control.className = 'w-full min-w-0 rounded-lg bg-black/30 border border-white/10 p-2 text-sm text-gray-200';
                    control.autocomplete = 'off'; label.append(control); fields.append(label); controls[name] = control;
                };
                const input = (name, limit, multiline = false, type = 'text') => {
                    const control = make(multiline ? 'textarea' : 'input', '');
                    if (multiline) control.rows = 3; else control.type = type;
                    if (limit) control.maxLength = limit;
                    control.value = record?.[name] || ''; field(name, control);
                };
                const select = (name, options, fallback) => {
                    const control = make('select', '');
                    for (const [value, label] of options) {
                        const option = make('option', label); option.value = value; control.append(option);
                    }
                    control.value = record?.[name] || fallback; field(name, control);
                };
                input('title', 120);
                select('category', supportCategories, 'other');
                select('priority', supportPriorities, 'normal');
                select('responsible', studioParties, '');
                input('assignee', 80);
                input('followUpOn', null, false, 'date');
                select('status', !record ? supportStatuses.filter(([value]) => value === 'open') :
                    record.status === 'resolved' ? supportStatuses.filter(([value]) => ['open', 'resolved'].includes(value)) : supportStatuses, 'open');
                input('description', 500, true); input('nextAction', 500, true); input('resolutionNote', 500, true);
                const notice = make('p', '', 'text-xs text-gray-300 break-words');
                notice.setAttribute('role', 'status');
                const updateResolution = () => {
                    controls.resolutionNote.disabled = controls.status.value !== 'resolved';
                };
                controls.status.onchange = updateResolution; updateResolution();
                const initial = Object.fromEntries(Object.keys(supportFields).map(key => [key, controls[key].value]));
                editorDirty = () => controls.followUpOn.validity?.badInput ||
                    Object.keys(supportFields).some(key => controls[key].value !== initial[key]);
                const discard = button('Discard edits', () => chooseEditor(id, record));
                const save = button('Save request', async () => {
                    if (saving || switching || projectSaveBusy || !isCurrent()) return;
                    const draft = Object.fromEntries(Object.keys(supportFields).map(key => [key, controls[key].value]));
                    try {
                        if (controls.followUpOn.validity?.badInput) {
                            const error = new Error('Enter a valid calendar date.'); error.supportField = 'followUpOn'; throw error;
                        }
                        normalizeSupportInput(draft, record);
                        saving = true;
                        for (const el of [...navigation, ...Object.values(controls), save, discard]) el.disabled = true;
                        notice.textContent = 'Saving…';
                        const result = await saveProjectSupportRequest(projectId, id, record?.version || 0, draft);
                        if (!isCurrent()) return;
                        loaded.supportRequests = result.records;
                        renderStudioSupport(projectId, loaded, id);
                        document.getElementById('support-field-title')?.focus();
                    } catch (error) {
                        if (!isCurrent()) return;
                        const known = /^(This request |New requests |Reopen a |Enter a |Add a |Choose a |Keep |Support history |Support records |Project not found|Invalid support)/;
                        notice.textContent = known.test(error.message) ? error.message :
                            'Save not confirmed. Reopen the project to check the saved state; retrying this request will not duplicate it.';
                        if (error.supportField) controls[error.supportField]?.focus();
                    } finally {
                        saving = false;
                        for (const el of [...navigation, ...Object.values(controls), save, discard]) el.disabled = false;
                        updateResolution();
                    }
                });
                save.id = 'support-save';
                editor.append(fields, save, discard, notice);
                if (record?.history?.length) {
                    const history = make('div', '', 'space-y-2');
                    history.append(make('h5', 'Request history', 'text-xs font-bold text-gray-300'));
                    for (const event of [...record.history].reverse()) {
                        const eventBox = make('div', '', 'rounded-lg border border-white/10 p-3 space-y-1');
                        eventBox.append(make('p', event.type + ' · ' + event.at, 'text-xs font-bold text-gray-300 break-words'));
                        for (const [key, change] of Object.entries(event.changes || {})) {
                            eventBox.append(make('p', (supportFields[key] || key) + ': ' +
                                (change.from || '—') + ' → ' + (change.to || '—'), 'text-xs text-gray-400 whitespace-pre-wrap break-words'));
                        }
                        history.append(eventBox);
                    }
                    editor.append(history);
                }
            }
            if (selectedId) {
                const record = saved.find(([id]) => id === selectedId)?.[1];
                if (record) showEditor(selectedId, record);
            }
        }
