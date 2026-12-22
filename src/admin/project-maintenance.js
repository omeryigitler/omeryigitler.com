        // Internal maintenance/support records. These do not sign, renew, bill or
        // change a project's pricing selection, settlement or handover checklist.
        const maintenanceStates = [['', 'Not recorded'], ['draft', 'Draft / proposed'], ['recorded', 'Arrangement recorded'], ['none', 'No arrangement']];
        const maintenancePeriods = [['', 'Not recorded'], ['none', 'No renewal planned'], ['monthly', 'Monthly'],
            ['quarterly', 'Quarterly'], ['semiannual', 'Every six months'], ['annual', 'Annual'], ['custom', 'Other / custom']];
        const maintenanceChannels = [['', 'Not recorded'], ['email', 'Email'], ['whatsapp', 'WhatsApp'],
            ['phone', 'Phone'], ['portal', 'Support portal'], ['other', 'Other']];
        const maintenanceSupportStatuses = [['', 'No request recorded'], ['open', 'Open'], ['in-progress', 'In progress'],
            ['waiting-client', 'Waiting for client'], ['waiting-studio', 'Waiting for studio'], ['resolved', 'Resolved']];
        const maintenanceWindowDays = 30;

        function maintenanceFollowUp(record = {}, now = new Date()) {
            record = record || {};
            const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
            const start = studioCalendarDay(record.startsOn);
            const end = studioCalendarDay(record.endsOn);
            const days = end === null ? null : (end - today) / 86400000;
            let state = 'none';
            let label = record.state === 'draft' ? 'Maintenance · draft, no arrangement recorded' : 'No maintenance recorded';
            if (record.state === 'recorded') {
                if ((record.startsOn && start === null) || (record.endsOn && end === null) ||
                    (start !== null && end !== null && start > end)) {
                    state = 'review';
                    label = 'Maintenance · check recorded dates';
                } else if (start !== null && start > today) {
                    state = 'scheduled';
                    label = 'Maintenance scheduled · starts ' + record.startsOn;
                } else if (days !== null && days < 0) {
                    state = 'expired';
                    label = 'Maintenance expired · ' + record.endsOn;
                } else if (days !== null && days <= maintenanceWindowDays) {
                    state = 'ending';
                    label = days === 0 ? 'Maintenance ends today' : 'Maintenance ends in ' + days + 'd';
                } else {
                    state = 'active';
                    label = 'Maintenance active · ' + (end === null ? 'no end date recorded' : 'ends ' + record.endsOn);
                }
            } else if (record.state && !['draft', 'none'].includes(record.state)) {
                state = 'review';
                label = 'Maintenance · check arrangement record';
            }
            const responsible = ['client', 'studio', 'shared', 'third-party'].includes(record.responsibleParty);
            const needsResponsibility = ['scheduled', 'active', 'ending'].includes(state) && !responsible;
            if (needsResponsibility) label += ' · responsible party unclear';

            const openSupport = ['open', 'in-progress', 'waiting-client', 'waiting-studio'].includes(record.supportStatus);
            const supportDue = studioCalendarDay(record.supportDueOn);
            const supportDays = supportDue === null ? null : (supportDue - today) / 86400000;
            const supportLabel = openSupport ? 'Support · ' +
                maintenanceSupportStatuses.find(([value]) => value === record.supportStatus)[1] +
                (supportDays === null ? '' : supportDays < 0 ? ' · follow-up overdue' :
                    supportDays === 0 ? ' · follow-up today' : ' · follow-up ' + record.supportDueOn) : '';
            return { state, label, days, needsResponsibility, openSupport, supportDays, supportLabel,
                queue: 'maintenance-' + state };
        }

        function renderStudioMaintenance(record = {}) {
            record = record || {};
            const accounts = document.getElementById('studio-accounts');
            if (!accounts) return;
            let panel = document.getElementById('studio-maintenance');
            if (!panel) {
                panel = document.createElement('details');
                panel.id = 'studio-maintenance';
                panel.className = 'border border-white/10 rounded-xl p-3 space-y-4';
                accounts.after(panel);
            }
            panel.replaceChildren();
            panel.open = false;
            const summary = document.createElement('summary');
            summary.className = 'cursor-pointer text-sm font-bold text-taurusGold break-words';
            const hint = document.createElement('p');
            hint.className = 'text-xs text-gray-400';
            hint.textContent = 'Internal record only. Recording an arrangement does not confirm a signature, schedule a renewal, send a message or create a payment. Do not enter credentials or sensitive customer details. Save Changes to keep edits.';
            const grid = document.createElement('div');
            grid.className = 'grid grid-cols-1 sm:grid-cols-2 gap-3';
            const field = (caption, name, control) => {
                const label = document.createElement('label');
                label.className = 'flex flex-col gap-2 min-w-0 text-xs text-gray-400';
                label.textContent = caption;
                control.id = 'maintenance-' + name;
                control.className = 'w-full min-w-0 bg-black/30 border border-white/10 rounded-lg p-2 text-sm text-gray-200';
                control.autocomplete = 'off';
                label.append(control);
                grid.append(label);
                return control;
            };
            const choose = (caption, name, options, value) => {
                const control = document.createElement('select');
                if (value && !options.some(([choice]) => choice === value))
                    options = [...options, [value, 'Legacy: ' + value]];
                for (const [choice, label] of options) {
                    const option = document.createElement('option');
                    option.value = choice;
                    option.textContent = label;
                    control.append(option);
                }
                control.value = value || '';
                return field(caption, name, control);
            };
            const input = (caption, name, type, value) => {
                const control = document.createElement('input');
                control.type = type;
                control.value = value || '';
                return field(caption, name, control);
            };
            const notes = (caption, name, value, limit, placeholder) => {
                const control = document.createElement('textarea');
                control.rows = 3;
                control.maxLength = limit;
                control.placeholder = placeholder;
                control.value = value || '';
                return field(caption, name, control);
            };
            const heading = title => {
                const el = document.createElement('h5');
                el.className = 'text-xs font-bold text-gray-200 sm:col-span-2';
                el.textContent = title;
                grid.append(el);
            };
            const state = choose('Arrangement record', 'state', maintenanceStates, record.state);
            const period = choose('Renewal period (record only)', 'period', maintenancePeriods, record.renewalPeriod);
            const start = input('Start date (optional)', 'start', 'date', record.startsOn);
            const end = input('End date (optional)', 'end', 'date', record.endsOn);
            const responsible = choose('Responsible party', 'responsible', studioParties, record.responsibleParty);
            const channel = choose('Support channel', 'channel', maintenanceChannels, record.channel);
            const fee = input('Recorded fee per period', 'fee', 'text',
                Number.isSafeInteger(record.feeMinor) ? (record.feeMinor / 100).toFixed(2) : '');
            fee.inputMode = 'decimal';
            fee.maxLength = 12;
            fee.placeholder = 'Not recorded';
            choose('Fee currency', 'currency', studioCurrencies.map(value => [value, value || 'Not recorded']), record.currency);
            notes('Included work / scope', 'included', record.included, 2000, 'e.g. backups and security updates');
            notes('Excluded work', 'excluded', record.excluded, 2000, 'e.g. new pages or redesigns');
            heading('Support follow-up');
            const supportStatus = choose('Request status', 'support-status', maintenanceSupportStatuses, record.supportStatus);
            const supportDue = input('Next follow-up date (optional)', 'support-due', 'date', record.supportDueOn);
            notes('Support request (internal)', 'support-request', record.supportRequest, 500, 'Short description of the current request');
            notes('Next action (internal)', 'support-next', record.supportNextAction, 500, 'What needs to happen next');
            const notice = document.createElement('p');
            notice.className = 'text-xs text-gray-300 break-words';
            notice.setAttribute('role', 'status');
            const updateNotice = () => {
                const followUp = maintenanceFollowUp({ state: state.value, startsOn: start.value, endsOn: end.value,
                    responsibleParty: responsible.value, supportStatus: supportStatus.value, supportDueOn: supportDue.value });
                summary.textContent = 'Maintenance & support · ' + followUp.label +
                    (followUp.openSupport ? ' · Support open' : '');
                notice.textContent = followUp.supportLabel || 'No open support request recorded.';
                if (start.validity?.badInput || end.validity?.badInput)
                    summary.textContent = 'Maintenance & support · Check dates';
            };
            grid.addEventListener('input', updateNotice);
            grid.addEventListener('change', updateNotice);
            updateNotice();
            panel.append(summary, hint, grid, notice);
        }

        function readStudioMaintenance(previous) {
            const control = name => document.getElementById('maintenance-' + name);
            if (!control('state')) return previous;
            const old = previous || {};
            const invalid = (name, message) => {
                const error = new Error('Maintenance: ' + message);
                error.studioField = control(name);
                error.studioAlert = 'CHECK MAINTENANCE';
                throw error;
            };
            const select = (name, options) => {
                const value = control(name).value;
                if (!options.some(([choice]) => choice === value)) invalid(name, 'Choose a valid option.');
                return value;
            };
            const date = name => {
                const field = control(name);
                if (field.validity?.badInput || (field.value && studioCalendarDay(field.value) === null))
                    invalid(name, 'Enter a valid calendar date.');
                return field.value;
            };
            const note = (name, max) => {
                const value = control(name).value.trim();
                if (value.length > max) invalid(name, 'Keep this note within ' + max + ' characters.');
                return value;
            };
            const startsOn = date('start');
            const endsOn = date('end');
            if (startsOn && endsOn && studioCalendarDay(startsOn) > studioCalendarDay(endsOn))
                invalid('end', 'End date cannot be before start date.');
            let feeMinor;
            try { feeMinor = studioFeeMinor(control('fee').value.trim()); }
            catch { invalid('fee', 'Enter a non-negative fee with up to two decimals.'); }
            const currency = select('currency', studioCurrencies.map(value => [value]));
            if (feeMinor !== null && !currency) invalid('currency', 'Choose the fee currency.');
            const record = {
                ...old,
                state: select('state', maintenanceStates),
                startsOn, endsOn,
                renewalPeriod: select('period', maintenancePeriods),
                responsibleParty: select('responsible', studioParties),
                channel: select('channel', maintenanceChannels),
                included: note('included', 2000),
                excluded: note('excluded', 2000),
                feeMinor, currency,
                supportStatus: select('support-status', maintenanceSupportStatuses),
                supportDueOn: date('support-due'),
                supportRequest: note('support-request', 500),
                supportNextAction: note('support-next', 500)
            };
            if (!record.supportStatus && (record.supportRequest || record.supportNextAction || record.supportDueOn))
                invalid('support-status', 'Choose a support request status for the recorded follow-up.');
            // Do not materialize an empty record on older projects.
            return previous || Object.values(record).some(value => value !== '' && value !== null) ? record : undefined;
        }
