(() => {
  const match = /^#([A-Za-z0-9_-]{1,128})\.([a-f0-9]{64})$/.exec(location.hash);
  history.replaceState(null, '', location.pathname);
  const form = document.querySelector('form');
  const notice = document.querySelector('#notice');
  const sections = [...form.querySelectorAll('section')];
  const [back, next] = form.querySelectorAll('button');
  const error = form.querySelector('[role=alert]');
  const last = sections.length - 1;
  let step = 0;
  const unavailable = 'This link is invalid, expired or already used. Contact the studio if you need help.';

  async function request(action, answers) {
    const response = await fetch('/api/agent?action=onboarding-' + action, {
      method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: match[1], token: match[2], answers }),
      signal: AbortSignal.timeout(20000)
    });
    if (response.status === 410) return unavailable;
    if (response.status === 400) throw new Error('validation');
    if (!response.ok || !(await response.json()).ok) throw new Error('offline');
    return '';
  }

  function show(index) {
    step = index;
    error.textContent = '';
    sections.forEach((section, i) => { section.hidden = i !== step; });
    form.querySelector('progress').value = step + 1;
    form.querySelector('#step').textContent = 'Step ' + (step + 1) + ' of ' + sections.length;
    back.hidden = step === 0;
    next.textContent = step === last ? 'Send brief' : 'Continue';
    if (step === last) {
      const review = form.querySelector('dl');
      review.replaceChildren();
      for (const field of form.querySelectorAll('input,textarea,select')) {
        const label = document.createElement('dt');
        label.textContent = field.labels[0].firstChild.textContent;
        const value = document.createElement('dd');
        value.textContent = field.value.trim() || '—';
        review.append(label, value);
      }
    }
    sections[step].querySelector('h1').focus();
    window.scrollTo(0, 0);
  }

  back.onclick = () => show(step - 1);
  form.onsubmit = async event => {
    event.preventDefault();
    if (next.disabled || form.hidden) return;
    for (const field of sections[step].querySelectorAll('input,textarea')) {
      field.value = field.value.trim();
      if (!field.reportValidity()) return;
    }
    if (step < last) return show(step + 1);
    next.disabled = back.disabled = true;
    next.textContent = 'Sending…';
    try {
      const message = await request('submit', Object.fromEntries(new FormData(form)));
      form.reset();
      form.querySelector('dl').replaceChildren();
      form.hidden = true;
      notice.textContent = message || 'Thank you. The studio has received your brief.';
      window.scrollTo(0, 0);
    } catch (reason) {
      error.textContent = reason.message === 'validation' ? 'Check your email and shared folder link before sending again.' :
        'We could not confirm delivery. Your answers are still here. Please try again.';
      next.disabled = back.disabled = false;
      next.textContent = 'Send brief';
    }
  };

  if (!match) return void (notice.textContent = unavailable);
  request('check').then(message => {
    notice.textContent = message;
    if (!message) {
      form.hidden = false;
      show(0);
    }
  }).catch(() => { notice.textContent = 'Could not verify the invitation. Reopen the original link to retry.'; });
})();
