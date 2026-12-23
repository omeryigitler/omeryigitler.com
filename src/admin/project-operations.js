        // Shared by Projects, the standalone new-project form and its pricing handoff.
        async function projectOperation(operation, values) {
            const response = await fetch('/api/agent?action=studio-project-manage', {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...values, operation })
            });
            const result = await response.json();
            if (!response.ok || !result.ok) throw new Error(result.error || 'Reopen the project to check the current record.');
            return result;
        }

        const studioTemplates = {
            landing: ['Landing page', 'Goal and audience\nPrimary offer\nSections and copy\nCall to action and conversion tracking', 'Test calls to action and conversions'],
            corporate: ['Corporate website', 'Business and audience\nPages and navigation\nServices and case studies\nContact routes and languages', 'Check navigation, contact routes and languages'],
            shop: ['E-commerce', 'Catalogue and variants\nShipping and tax rules\nCheckout and returns\nOrder confirmations', 'Check cart, shipping and sandbox checkout'],
            custom: ['Custom project', 'Goals and constraints\nDeliverables and milestones\nIntegrations\nAcceptance criteria', 'Verify agreed acceptance criteria']
        };
        const studioLaunchChecks = {
            mobile: 'Mobile and desktop layouts', seo: 'Titles, descriptions and indexing',
            ssl: 'Domain, HTTPS and redirects', forms: 'Forms and delivery to a test inbox',
            performance: 'Page speed and image sizes', backup: 'Backup and recovery plan'
        };

        function renderLaunchChecks(studio = {}) {
            const panel = document.getElementById('studio-launch');
            if (!panel) return;
            const template = Object.hasOwn(studioTemplates, studio.template) ? studio.template : '';
            panel.dataset.template = template;
            const checks = { ...studioLaunchChecks };
            if (template) checks[template] = studioTemplates[template][2];
            panel.innerHTML = '<summary></summary><p>Record checks performed manually. Save Changes to keep them.</p><div class="ops-checks"></div>';
            const grid = panel.querySelector('div');
            for (const [id, label] of Object.entries(checks)) {
                const row = document.createElement('label');
                const input = document.createElement('input');
                input.type = 'checkbox';
                input.id = 'launch-' + id;
                input.checked = studio.launch?.[id] === true;
                row.append(input, label);
                grid.append(row);
            }
            panel.onchange = () => {
                panel.querySelector('summary').textContent = 'Launch checklist · ' + grid.querySelectorAll(':checked').length +
                    '/' + Object.keys(checks).length + (template ? ' · ' + studioTemplates[template][0] : '');
            };
            panel.onchange();
        }

        function readLaunchChecks() {
            const panel = document.getElementById('studio-launch');
            if (!panel) return {};
            const launch = Object.fromEntries([...panel.querySelectorAll('input')].map(input => [input.id.slice(7), input.checked]));
            return { template: panel.dataset.template, launch };
        }

        async function setupManualProject(version) {
            const panel = document.getElementById('project-identity');
            const client = document.getElementById('manual-client');
            const name = document.getElementById('p-client');
            const email = document.getElementById('p-email');
            const template = document.getElementById('manual-template');
            const brief = document.getElementById('studio-brief');
            panel.hidden = false;
            panel.dataset.request = crypto.randomUUID();
            client.replaceChildren(new Option('Loading clients…', ''));
            client.disabled = true;
            template.replaceChildren(new Option('Blank project', ''), ...Object.entries(studioTemplates).map(([k, v]) => new Option(v[0], k)));
            template.onchange = () => {
                const previous = readLaunchChecks();
                if (!brief.value || brief.value === studioTemplates[previous.template]?.[1]) brief.value = studioTemplates[template.value]?.[1] || '';
                renderLaunchChecks({ template: template.value, launch: previous.launch });
            };
            try {
                const docs = (await db.collection('clients').get()).docs;
                if (version !== projectModalVersion) return;
                const clients = new Map(docs.map(doc => [doc.id, doc.data()]));
                const caption = item => [item.name, item.email].filter(Boolean).join(' · ');
                client.replaceChildren(new Option('Choose a client', ''), new Option('Create a new client', 'new'),
                    ...[...clients].sort((a,b) => caption(a[1]).localeCompare(caption(b[1])))
                        .map(([id, item]) => new Option(caption(item) + ' · #' + id, 'client:' + id)));
                client.disabled = false;
                client.onchange = () => {
                    const chosen = client.value === 'new' ? null : clients.get(client.value.slice(7));
                    name.readOnly = email.readOnly = !!chosen;
                    name.value = chosen?.name || '';
                    email.value = chosen?.email || '';
                };
                client.dispatchEvent(new Event('change'));
            } catch {
                if (version === projectModalVersion) client.replaceChildren(new Option('Reopen to retry loading clients', ''));
            }
        }

        async function createManualProject(data) {
            const version = projectModalVersion;
            const select = document.getElementById('manual-client');
            const currency = document.getElementById('manual-currency').value;
            const selection = select.value;
            if (!selection || select.disabled || !currency) {
                switchProjectTab('overview');
                throw new Error('Choose an existing client or New client and select a currency.');
            }
            const values = {
                requestId: document.getElementById('project-identity').dataset.request, currency,
                ...(selection === 'new' ? { newClient: true } : { clientId: selection.slice(7) }),
                clientName: data.clientName, clientEmail: data.clientEmail, projectName: data.projectName,
                description: data.description, status: data.status, dueDate: data.dueDate || null, studio: data.studio
            };
            if (values.newClient) {
                const match = (data.clientEmail || data.clientName).trim().toLowerCase();
                const possible = [...select.options].some(option => option.value.startsWith('client:') &&
                    option.textContent.toLowerCase().split(' · ').includes(match));
                if (possible) {
                    const confirm = await systemConfirm('POSSIBLE DUPLICATE',
                        'An existing client matches these details. Create a separate client anyway?', 'alert-triangle');
                    if (!confirm || version !== projectModalVersion) return null;
                    values.allowSeparate = true;
                }
            }
            const saved = await projectOperation('create', values);
            return saved.projectId;
        }

        function renderProjectTrash(rows) {
            const panel = document.getElementById('project-trash');
            if (!panel) return;
            panel.hidden = !rows.length;
            panel.querySelector('summary').textContent = 'Trash · ' + rows.length;
            const list = panel.querySelector('div');
            list.replaceChildren();
            for (const [id, data] of rows) {
                const row = document.createElement('div');
                row.className = 'ops-row';
                const title = document.createElement('span');
                title.textContent = (data.projectName || data.name || id) + ' · ' + new Date(data.trashedAt).toLocaleDateString('en-GB');
                const restore = document.createElement('button');
                restore.type = 'button';
                restore.textContent = 'Restore';
                restore.onclick = async () => {
                    if (!await systemConfirm('RESTORE PROJECT', 'Restore this project and its links? Revoked brief links stay closed.', 'rotate-ccw') || !restore.isConnected) return;
                    restore.disabled = true;
                    try { await projectOperation('restore', { projectId: id, version: data.trashVersion }); }
                    catch (error) { systemAlert('RESTORE NOT CONFIRMED', error.message, 'alert-triangle'); }
                    finally { restore.disabled = false; }
                };
                row.append(title, restore);
                list.append(row);
            }
        }

        function projectEvents(data) {
            const events = [];
            function add(date, label) {
                if (!date) return;
                const time = date.toMillis?.() ?? new Date(date).getTime();
                if (Number.isFinite(time)) events.push({ time, label });
            }
            add(data.createdAt, 'Project created');
            add(data.onboarding?.submittedAt, 'Client brief received');
            for (const stage of data.workflowHistory || []) add(stage.at, 'Workflow · ' + stage.stage);
            for (const phase of projectRoadmapPhases) {
                const record = data.roadmap?.[phase.id];
                for (const entry of record?.review?.history || [])
                    add(entry.at, phase.label + ' · ' + (phaseReviewLabels[entry.status] || entry.status) + ' · V' + entry.version);
                if (record?.done) add(record.date, phase.label + ' · completed');
            }
            for (const [, ticket] of supportEntries(data.supportRequests))
                for (const action of ticket.history || []) add(action.at, 'Support ' + action.type + ' · ' + ticket.title);
            for (const item of data.settlement?.payments || [])
                add(item.recordedAt, 'Recorded ' + item.kind + ' · ' + settlementMoney(item.amount, data.settlement.currency));
            for (const cost of data.expenses?.entries || []) {
                add(cost.recordedAt, 'Cost · ' + cost.category + ' · ' + settlementMoney(cost.amount, data.expenses.currency));
                add(cost.voidedAt, 'Cost voided · ' + cost.category);
            }
            const names = { trash: 'Moved to trash', restore: 'Restored from trash', backup: 'Project backup saved',
                recover: 'Project backup restored', edit: 'Project updated', archive: 'Project archived', reopen: 'Project reopened' };
            for (const event of data.operationLog || []) add(event.at, names[event.type] || 'Project updated');
            return events.sort((a,b) => b.time - a.time);
        }

        function renderProjectTimeline(data) {
            const panel = document.getElementById('project-timeline');
            if (!panel) return;
            panel.replaceChildren();
            const events = data ? projectEvents(data) : [];
            if (!events.length) panel.textContent = 'No recorded activity yet.';
            for (const { time, label } of events) {
                const item = document.createElement('li');
                const stamp = document.createElement('time');
                stamp.dateTime = new Date(time).toISOString();
                stamp.textContent = new Date(time).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
                item.append(stamp, label);
                panel.append(item);
            }
        }

        function projectExport(data) {
            const keys = ['projectNumber','projectName','name','status','description','dueDate','deliveryDate','currency','budget',
                'workflowStage','workflowHistory','operationLog','roadmap','supportRequests','settlement','expenses','studio'];
            const values = Object.fromEntries(keys.filter(k => Object.hasOwn(data, k)).map(k => [k, data[k]]));
            return JSON.stringify({ format: 'studio-project-v1', exportedAt: new Date().toISOString(), project: values },
                (key, value) => /secret|password|token|key$|credential|updatedBy|actorId|privateKey/i.test(key) ? undefined : value, 2);
        }

        function renderProjectBackups(data) {
            const panel = document.getElementById('project-backups');
            if (!panel) return;
            panel.hidden = !data?.id;
            panel.replaceChildren();
            if (!data?.id) return;
            const version = projectModalVersion;
            const current = () => version === projectModalVersion && currentProjectData === data;
            panel.innerHTML = `<h4>Project backups</h4>
                <p>Save a private copy of the project title, notes, delivery date and Studio tab. Restoring leaves the client, approvals, support tickets and financial history intact.</p>
                <div class="ops-actions"><button type="button" data-backup>Save backup</button>
                <button type="button" data-list-backups>View backups</button><button type="button" data-export>Export JSON</button></div>
                <p>JSON includes internal records and financial figures. Keep the download private. Restore from saved backups only.</p>
                <p role="status"></p><div data-versions></div>`;
            const notice = panel.querySelector('[role=status]');
            const list = panel.querySelector('[data-versions]');
            async function run(operation, extra = {}) {
                if (!current() || !projectFormReady()) return;
                if (projectChangedFields().length) {
                    notice.textContent = 'Save your edits and reopen this project first.';
                    return;
                }
                panel.inert = true;
                notice.textContent = 'Loading…';
                try {
                    const result = await projectOperation(operation, { projectId: data.id, ...extra });
                    if (!current()) return;
                    if (operation === 'recover') return openProjectModal(data.id, null, 'documents');
                    const info = operation === 'backups' ? result : await projectOperation('backups', { projectId: data.id });
                    if (!current()) return;
                    if (operation === 'backup') {
                        data.operationLog = [...(data.operationLog || []), { type: 'backup', at: info.backups.find(v => v.id === result.backupId)?.savedAt }];
                    }
                    notice.textContent = info.backups.length ? 'Most recent backups' : 'No saved backups.';
                    list.replaceChildren();
                    for (const backup of info.backups) {
                        const row = document.createElement('div');
                        row.className = 'ops-row';
                        const text = document.createElement('span');
                        text.textContent = new Date(backup.savedAt).toLocaleString('en-GB') + ' · ' + backup.reason;
                        const restore = document.createElement('button');
                        restore.type = 'button';
                        restore.textContent = 'Restore';
                        restore.onclick = async () => {
                            if (await systemConfirm('RESTORE BACKUP', 'Replace the saved project details with this version? A backup of the current details will be saved first.', 'rotate-ccw'))
                                await run('recover', { backupId: backup.id, revision: info.revision });
                        };
                        row.append(text, restore);
                        list.append(row);
                    }
                } catch (error) { if (current()) notice.textContent = error.message; }
                finally { if (current()) panel.inert = false; }
            }
            panel.inert = false;
            panel.querySelector('[data-backup]').onclick = () => run('backup');
            panel.querySelector('[data-list-backups]').onclick = () => run('backups');
            panel.querySelector('[data-export]').onclick = async () => {
                if (!current() || !await systemConfirm('PRIVATE EXPORT', 'Download saved project details and internal records to this device?', 'download') || !current()) return;
                const link = document.createElement('a');
                link.download = 'studio-project-' + data.id + '.json';
                link.href = URL.createObjectURL(new Blob([projectExport(data)], { type: 'application/json' }));
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 5000);
            };
        }
