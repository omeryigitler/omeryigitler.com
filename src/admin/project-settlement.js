        function settlementMoney(amount, currency) {
            return new Intl.NumberFormat(currency === 'TRY' ? 'tr-TR' : 'en-GB', {
                style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2
            }).format(amount / 100);
        }

        function settlementAmount(raw) {
            const match = /^(\d{1,10})(?:[.,](\d{1,2}))?$/.exec(raw.trim());
            if (!match) throw new Error('Use up to two decimals without thousands separators.');
            return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
        }

        function settlementSummary(record) {
            const { total, deposit, received, currency } = record;
            const balance = total - received;
            const depositLeft = Math.max(0, deposit - received);
            const depositLabel = !deposit ? 'No deposit' : depositLeft ?
                'Deposit remaining ' + settlementMoney(depositLeft, currency) : 'Deposit covered';
            const balanceLabel = balance ? 'Balance ' + settlementMoney(balance, currency) : 'Paid in full';
            return { balance, depositLeft, depositLabel, balanceLabel };
        }

        async function displayLinkedProposal(label, data) {
            if (!data.quoteId) return;
            label.textContent = 'Loading proposal…';
            try {
                const snapshot = await db.collection('quotes').doc(data.quoteId).get();
                if (!label.isConnected) return;
                const quote = snapshot.data();
                if (!quote || (quote.projectId && quote.projectId !== data.id)) {
                    label.textContent = 'Linked proposal unavailable';
                    return;
                }
                const amount = ['EUR', 'TRY'].includes(quote.currency) && Number.isFinite(quote.totalPrice)
                    ? settlementMoney(Math.round(quote.totalPrice * 100), quote.currency) : '';
                label.textContent = [quote.quoteNumber || 'Proposal', quote.status || 'Unknown status', amount].filter(Boolean).join(' · ');
            } catch {
                label.textContent = 'Could not load proposal status.';
            }
        }

        function showSettlement() {
            if (currentTab !== 'financials' || !editingProjectId || !currentProjectData ||
                document.getElementById('project-settlement')) return;
            const data = currentProjectData;
            const projectId = editingProjectId;
            let record = data.settlement;
            const currency = record?.currency || data.currency || 'TRY';
            const panel = document.createElement('section');
            panel.id = 'project-settlement';
            panel.className = 'mb-5 p-5 space-y-4 rounded-2xl bg-white/5 border border-white/10 text-sm text-gray-200';
            document.querySelector('#tab-financials > div').prepend(panel);
            if (!['EUR', 'TRY'].includes(currency)) {
                panel.textContent = 'Payment tracking supports EUR and TRY projects.';
                return;
            }
            panel.innerHTML = `
                <h4 class="text-lg font-bold text-white">Contract & payments · ${currency}</h4>
                <p class="text-taurusGold" data-proposal>No proposal linked</p>
                <p class="text-xs text-gray-400">Record payments already received. Include the deposit in the received total. No charge or email is sent.</p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3" data-fields></div>
                <p class="text-taurusGold" data-summary aria-live="polite"></p>
                <button type="button" class="rounded-xl bg-taurusGold text-black font-bold px-4 py-3">Save payment record</button>
                <button type="button" data-reset hidden class="px-4 py-3 text-gray-300">Discard edits</button>
                <p role="status" class="text-xs text-gray-300"></p>`;
            displayLinkedProposal(panel.querySelector('[data-proposal]'), data);
            const notice = panel.querySelector('[role=status]');
            const summary = panel.querySelector('[data-summary]');
            const save = panel.querySelector('button');
            const reset = panel.querySelector('[data-reset]');
            reset.onclick = () => {
                panel.remove();
                showSettlement();
            };
            const fields = {};
            const estimate = data.budget || data.breakdown?.finalTotal;
            for (const [key, caption] of Object.entries({
                total: 'Agreed fee', signedOn: 'Signed on (optional)', deposit: 'Agreed deposit',
                received: 'Total received incl. deposit', dueOn: 'Balance due (optional)'
            })) {
                const label = document.createElement('label');
                label.className = 'flex flex-col gap-2 min-w-0 text-xs text-gray-400';
                label.textContent = caption;
                const input = document.createElement('input');
                input.className = 'w-full min-w-0 rounded-lg bg-black/30 border border-white/10 p-3 text-base text-white';
                if (key.endsWith('On')) {
                    input.type = 'date';
                    input.value = record?.[key] || '';
                } else {
                    input.inputMode = 'decimal';
                    input.value = record ? (record[key] / 100).toFixed(2) :
                        key !== 'total' ? '0.00' : estimate > 0 ? Number(estimate).toFixed(2) : '';
                }
                fields[key] = input;
                label.append(input);
                panel.querySelector('[data-fields]').append(label);
            }

            const ledger = document.createElement('div');
            ledger.className = 'ops-ledger';
            ledger.innerHTML = `
                <h5>Payment history</h5>
                <div data-payments class="ops-rows"></div>
                <div class="ops-fields">
                    <label>Payment type<select id="payment-kind">
                        <option value="payment">Payment</option><option value="deposit">Deposit</option>
                        <option value="interim">Interim</option><option value="final">Final</option>
                        <option value="correction">Correction</option>
                    </select></label>
                    <label>Payment date<input id="payment-date" type="date"></label>
                    <label>Amount to add<input id="payment-add" inputmode="decimal" placeholder="0.00"></label>
                </div>
                <p class="text-xs text-gray-400">Add an amount or edit the received total above. Saving records only the difference. For a reduction, use Correction and edit the total.</p>`;
            panel.querySelector('[data-fields]').after?.(ledger);
            const kind = ledger.querySelector('#payment-kind');
            const paidOn = ledger.querySelector('#payment-date');
            const extra = ledger.querySelector('#payment-add');
            const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Malta' }).format(new Date());
            function refreshLedger() {
                const list = ledger.querySelector('[data-payments]');
                list.textContent = '';
                const payments = record?.payments || (record?.received ? [{ kind: 'opening', amount: record.received }] : []);
                if (!payments.length) list.textContent = 'No payments recorded.';
                for (const payment of payments.slice().reverse()) {
                    const row = document.createElement('p');
                    const label = payment.kind === 'opening' ? 'Existing balance received' : payment.kind;
                    row.textContent = [payment.date, label, settlementMoney(payment.amount, currency)].filter(Boolean).join(' · ');
                    list.append(row);
                }
                paidOn.value = paidOn.max = today;
                kind.value = 'payment';
                extra.value = '';
            }
            refreshLedger();
            extra.oninput = () => {
                try {
                    const amount = extra.value.trim() ? settlementAmount(extra.value) : 0;
                    fields.received.value = (((record?.received || 0) + amount) / 100).toFixed(2);
                } catch { fields.received.value = ''; }
            };
            fields.received.oninput = () => { extra.value = ''; };

            function read() {
                const total = settlementAmount(fields.total.value);
                const deposit = settlementAmount(fields.deposit.value);
                const received = settlementAmount(fields.received.value);
                if (!total || Math.max(deposit, received) > total)
                    throw new Error('Enter a positive fee covering both the deposit and the amount received.');
                if ([fields.signedOn, fields.dueOn, paidOn].some(input => input.validity?.badInput))
                    throw new Error('Enter valid calendar dates.');
                if (received !== (record?.received || 0) && (!paidOn.value || paidOn.value > today))
                    throw new Error('Enter the actual payment date.');
                return { projectId, currency, version: record?.version || 0, total, deposit, received,
                    paymentKind: kind.value, paymentOn: paidOn.value,
                    signedOn: fields.signedOn.value, dueOn: fields.dueOn.value };
            }
            function preview() {
                try {
                    const values = read();
                    const totals = settlementSummary(values);
                    summary.textContent = totals.depositLabel + ' · ' + totals.balanceLabel;
                } catch (error) {
                    summary.textContent = error.message;
                }
            }
            preview();
            if (!record) notice.textContent = 'Confirm the agreed fee before saving. A price estimate is only a starting point.';
            else if (data.currency && currency !== data.currency) notice.textContent = 'The project currency changed. This record remains in ' + currency + '.';
            panel.oninput = () => {
                reset.hidden = false;
                panel.dataset.dirty = 'true';
                notice.textContent = 'Unsaved changes. Use Save payment record.';
                preview();
            };
            save.onclick = async () => {
                const costs = document.getElementById('project-costs')?.dataset;
                if (costs?.dirty === 'true' || costs?.busy === 'true') {
                    notice.textContent = 'Finish or discard the pending cost before saving payments.';
                    return;
                }
                let values;
                try { values = read(); } catch (error) { notice.textContent = error.message; return; }
                if (panel.dataset.busy === 'true') return;
                reset.disabled = save.disabled = true;
                ledger.inert = true;
                panel.dataset.busy = 'true';
                Object.values(fields).forEach(input => { input.disabled = true; });
                try {
                    if (record && (values.received < record.received || (record.signedOn && record.signedOn !== values.signedOn))) {
                        const confirmed = await systemConfirm('Correct payment record', 'This changes recorded receipts or the signature date. Save this correction?', 'alert-triangle');
                        if (!confirmed || !panel.isConnected) return;
                    }
                    notice.textContent = 'Saving…';
                    const response = await fetch('/api/agent?action=studio-settlement-save', {
                        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(values)
                    });
                    const result = await response.json();
                    if (!response.ok || !result.ok || !result.settlement) {
                        notice.textContent = result.error || 'Could not confirm the save. Reopen this project.';
                        return;
                    }
                    if (!panel.isConnected) return;
                    record = data.settlement = result.settlement;
                    refreshLedger();
                    if (document.getElementById('project-costs')?.dataset.dirty === 'false') renderProjectCosts(data);
                    reset.hidden = true;
                    panel.dataset.dirty = 'false';
                    notice.textContent = 'Payment record saved.';
                } catch {
                    notice.textContent = 'Save unconfirmed. Reopen this project to check the record.';
                } finally {
                    ledger.inert = false;
                    reset.disabled = save.disabled = false;
                    panel.dataset.busy = 'false';
                    Object.values(fields).forEach(input => { input.disabled = false; });
                }
            };
        }
