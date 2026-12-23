        // Date-only inputs use the user's local calendar. Once that day is known,
        // stay in UTC for grid arithmetic and formatting (including DST changes).
        function workCalendarToday(now) {
            return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
        }

        function workCalendarRange(mode, anchor, offset = 0) {
            const stamp = studioCalendarDay(anchor);
            if (stamp === null) throw new RangeError('Invalid calendar date');
            const start = new Date(stamp);
            const month = mode === 'month';
            if (month) start.setUTCMonth(start.getUTCMonth() + offset, 1);
            else start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7 + 7 * offset);
            const end = new Date(start);
            if (month) end.setUTCMonth(end.getUTCMonth() + 1, 0);
            else end.setUTCDate(end.getUTCDate() + 6);
            if (end.getUTCFullYear() > 9999) end.setUTCFullYear(9999, 11, 31);
            const iso = date => date.toISOString().slice(0, 10);
            const label = month ? start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) :
                workDayLabel(start) + ' – ' + workDayLabel(end);
            return { first: iso(start), last: iso(end), label, padding: (start.getUTCDay() + 6) % 7,
                length: 1 + (end - start) / 86400000 };
        }

        function workDayLabel(date) {
            return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
        }

        // Items already have Daily work's priority order. Put each deadline on
        // exactly one day and preserve that order within each day's agenda.
        function workCalendarDays(items, range) {
            const first = studioCalendarDay(range.first);
            const days = Array.from({ length: range.length }, (_, i) => {
                const date = new Date(first + i * 86400000);
                return { key: date.toISOString().slice(0, 10), date, items: [] };
            });
            for (const item of items) {
                if (!item.date || item.date < range.first || item.date > range.last) continue;
                const day = studioCalendarDay(item.date);
                if (day !== null) days[(day - first) / 86400000].items.push(item);
            }
            return days;
        }

        function createProjectCalendar(panel, redraw) {
            const find = selector => panel.querySelector(selector);
            const calendar = find('[data-work-calendar]');
            const grid = find('[data-calendar-grid]');
            const jump = find('[data-calendar-jump]');
            const buttons = panel.querySelectorAll('[data-work-view]');
            const action = name => find('[data-calendar-action="' + name + '"]');
            const dateFilter = find('[data-daily-date]');
            let mode = 'list', anchor = '', single = false;

            function switchView(next) {
                if (mode !== next) single = false;
                mode = next;
                for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.workView === mode));
                find('[data-list-filter]').hidden = mode !== 'list';
                calendar.hidden = find('[data-calendar-filter]').hidden = mode === 'list';
                if (mode === 'list') grid.replaceChildren();
            }

            panel.onclick = event => {
                const button = event.target.closest('button');
                if (!button) return;
                const { workView, calendarAction, calendarDay } = button.dataset;
                if (workView) {
                    switchView(workView);
                } else if (calendarDay) {
                    single = !single || jump.value !== calendarDay;
                    anchor = calendarDay;
                } else if (calendarAction === 'undated') {
                    dateFilter.value = 'undated';
                    switchView('list');
                } else if (calendarAction === 'today') {
                    anchor = '';
                    single = true;
                } else if (calendarAction === 'period') {
                    single = false;
                } else if (calendarAction === 'previous' || calendarAction === 'next') {
                    const offset = calendarAction === 'previous' ? -1 : 1;
                    anchor = workCalendarRange(mode, jump.value, offset).first;
                    single = false;
                } else return;
                redraw();
                if (calendarDay) grid.querySelector('[data-calendar-day="' + calendarDay + '"]')?.focus({ preventScroll: true });
                if (calendarAction === 'undated') {
                    dateFilter.dispatchEvent(new Event('change'));
                    (dateFilter.parentElement.querySelector('[role="combobox"]') || dateFilter).focus();
                }
            };

            panel.onchange = event => {
                if (event.target === jump) {
                    if (!jump.validity.valid || (jump.value && studioCalendarDay(jump.value) === null)) return;
                    anchor = jump.value;
                    single = !!anchor;
                }
                redraw();
            };

            function render(view, now) {
                const today = workCalendarToday(now);
                const current = anchor || today;
                const range = workCalendarRange(mode, current);
                const days = workCalendarDays(view.items, range);
                const visible = days.filter(day => day.items.length && (!single || day.key === current));
                const total = visible.reduce((n, day) => n + day.items.length, 0);
                find('[data-calendar-range]').textContent = range.label;
                jump.value = current;
                action('previous').disabled = range.first <= '0001-01-01';
                action('next').disabled = range.last >= '9999-12-31';
                action('period').hidden = !single;
                action('period').textContent = 'Show full ' + mode;
                action('undated').hidden = view.counts.undated === 0;
                action('undated').textContent = 'No due date · ' + view.counts.undated;
                const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
                grid.innerHTML = weekdays.map(day => '<span>' + day + '</span>').join('') +
                    days.map(({ key, date, items }, index) => {
                        const first = items[0];
                        const count = items.length;
                        const label = workDayLabel(date) + ' · ' + count + (count === 1 ? ' deadline' : ' deadlines');
                        return `<button type="button" data-calendar-day="${key}" aria-label="${label}"
                            ${index === 0 ? 'style="grid-column-start:' + (range.padding + 1) + '"' : ''}
                            ${key === today ? 'aria-current="date"' : ''} aria-pressed="${single && key === current}"
                            ${key < today && count ? 'data-past' : ''}>
                            <span>${date.getUTCDate()}</span>
                            ${count ? '<strong>' + count + '</strong><small>' +
                                escapeAdminText(dailyWorkTypes[first.type] + ' · ' + first.title) + '</small>' : ''}
                        </button>`;
                    }).join('');
                const period = single ? workDayLabel(new Date(studioCalendarDay(current))) : range.label;
                find('[data-daily-count]').textContent = period + ' · ' + total + (total === 1 ? ' deadline' : ' deadlines');
                return visible.map(day => '<section class="space-y-2"><h4 class="text-sm text-white font-bold pt-2">' +
                    workDayLabel(day.date) + '</h4>' + day.items.map(dailyWorkTaskMarkup).join('') + '</section>').join('') ||
                    '<p class="text-sm text-gray-400 py-4">No deadlines match these dates and filters.</p>';
            }

            function clear() {
                switchView('list');
                panel.onclick = panel.onchange = null;
                jump.value = '';
                find('[data-calendar-range]').textContent = action('undated').textContent = '';
            }
            return { get active() { return mode !== 'list'; }, render, clear };
        }
