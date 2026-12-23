        function projectMargin(data) {
            const currency = data.settlement?.currency || data.currency || 'TRY';
            if (!['EUR','TRY'].includes(currency) || (data.expenses && data.expenses.currency !== currency)) return null;
            const costs = (data.expenses?.entries || []).filter(entry => !entry.voidedAt).reduce((sum, entry) => sum + entry.amount, 0);
            const terms = data.settlement;
            return { currency, costs, margin: terms ? terms.total - costs : null, cash: terms ? terms.received - costs : null };
        }

        function renderProjectCosts(data) {
            const panel = document.getElementById('project-costs');
            if (!panel) return;
            panel.hidden = !data?.id;
            panel.replaceChildren();
            panel.inert = false;
            panel.dataset.dirty = panel.dataset.busy = 'false';
            if (!data?.id) return;
            const totals = projectMargin(data);
            if (!totals) {
                panel.textContent = 'Check currency before combining payments and costs. No conversion was applied.';
                return;
            }
            const money = amount => amount === null ? 'No agreed fee' : settlementMoney(amount, totals.currency);
            panel.innerHTML = `<h4>Project profitability</h4>
                <div class="ops-totals">
                  <div>Recorded costs<strong>${money(totals.costs)}</strong></div>
                  <div>Agreed fee less costs<strong>${money(totals.margin)}</strong></div>
                  <div>Received less costs<strong>${money(totals.cash)}</strong></div>
                </div>
                <p>Enter actual costs in ${totals.currency}. Only these costs are deducted. Renewal and maintenance fees stay separate.</p>
                <div data-expenses></div>
                <div class="ops-fields">
                    <label>Category<select id="cost-category"><option>Domain</option><option>Hosting</option><option>Software</option><option>Contractor</option><option>Other</option></select></label>
                    <label>Cost date<input type="date" id="cost-date"></label>
                    <label>Amount<input inputmode="decimal" id="cost-amount" placeholder="0.00"></label>
                </div>
                <label>Internal note (optional)<input maxlength="160" id="cost-note" placeholder="Expense description"></label>
                <div class="ops-actions"><button type="button" data-add-cost>Record cost</button><button type="button" data-reset-cost>Discard edits</button></div>
                <p role="status"></p>`;
            const field = key => panel.querySelector('#cost-' + key);
            const notice = panel.querySelector('[role=status]');
            field('date').value = field('date').max = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Malta' }).format(new Date());
            panel.oninput = () => { panel.dataset.dirty = 'true'; };
            panel.querySelector('[data-reset-cost]').onclick = () => renderProjectCosts(data);
            const current = () => currentProjectData === data && editingProjectId === data.id;
            async function commit(operation, values) {
                if (!current() || panel.inert || projectSaveBusy) return;
                panel.inert = true;
                panel.dataset.busy = 'true';
                try {
                    const result = await projectOperation(operation, { ...values, projectId: data.id,
                        version: data.expenses?.version || 0, currency: totals.currency });
                    if (current()) {
                        data.expenses = result.expenses;
                        renderProjectCosts(data);
                        panel.querySelector('[role=status]').textContent = operation === 'add-cost' ? 'Cost recorded.' : 'Cost voided.';
                    }
                } catch (error) { if (current()) notice.textContent = error.message; }
                finally { if (current()) { panel.inert = false; panel.dataset.busy = 'false'; } }
            }
            panel.querySelector('[data-add-cost]').onclick = () => {
                try {
                    const amount = settlementAmount(field('amount').value);
                    if (!amount || !field('date').value || !field('date').validity.valid) throw new Error('Enter a positive cost and a date up to today.');
                    return commit('add-cost', { amount, date: field('date').value, note: field('note').value.trim(), category: field('category').value });
                } catch (error) { notice.textContent = error.message; }
            };
            for (const entry of [...(data.expenses?.entries || [])].reverse()) {
                const row = document.createElement('div');
                row.className = 'ops-row';
                const text = document.createElement('span');
                text.textContent = [entry.date, entry.category, entry.note, money(entry.amount), entry.voidedAt && 'Voided'].filter(Boolean).join(' · ');
                row.append(text);
                if (!entry.voidedAt) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.textContent = 'Void';
                    button.onclick = async () => {
                        if (panel.dataset.dirty === 'true') { notice.textContent = 'Record or discard the new cost first.'; return; }
                        if (await systemConfirm('VOID COST', 'Exclude this cost from the totals and keep its history?', 'alert-triangle'))
                            await commit('void-cost', { entryId: entry.id });
                    };
                    row.append(button);
                }
                panel.querySelector('[data-expenses]').append(row);
            }
        }
