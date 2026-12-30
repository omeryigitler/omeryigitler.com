(() => {
  const root = document.querySelector('[data-project-archive]');
  if (!root) return;
  // Preserve the established archive when provided; use the Portfolio catalog
  // as a local fallback so a missing global cannot empty the archive.
  const fallbackFilters = [
  { value: 'all', label: 'ALL' },
  { value: 'sites', label: 'SITES' },
  { value: 'commerce', label: 'COMMERCE' },
  { value: 'apps', label: 'APPS' },
  { value: 'tools', label: 'TOOLS' },
  { value: 'experiments', label: 'EXPERIMENTS' },
];
  const fallbackProjects = [
    { repo: '7hillsmotion', title: '7HillsMotion', category: 'sites', kind: 'Cinematic video production studio concept with an interactive project showcase and motion-led storytelling', stack: ['Responsive Design', 'Scroll Motion', 'Interactive Portfolio'], siteUrl: 'https://seven-hills-studio.yigitleromer.chatgpt.site/', siteLabel: 'DESIGN PREVIEW', previewUrl: '/assets/project-previews/7hillsmotion-home.webp' },
    { repo: 'yaso-nail-studio', title: 'YASO Nail Studio', category: 'sites', kind: 'Editorial beauty website concept with a live manicure colour and finish designer, lookbook and comparison', stack: ['Responsive Design', 'Interactive Nail Designer', 'Motion'], siteUrl: 'https://yasemin-dream-nails.yigitleromer.chatgpt.site/', siteLabel: 'DESIGN PREVIEW', previewUrl: '/assets/project-previews/yaso-nail-studio-home.webp' },
  {
    repo: 'yasemin-ozgan-nails',
    title: 'YASEMIN OZGAN',
    category: 'sites',
    kind: 'Editorial nail studio showcase with an interactive manicure gallery and finish comparison',
    stack: ['Responsive Design', 'Hover Gallery', 'French–Cherry Slider'],
    siteUrl: 'https://yasemin-ozgan-nails.vercel.app/',
    siteLabel: 'DESIGN PREVIEW',
    previewUrl: '/assets/project-previews/yasemin-ozgan-nails-home.webp',
  },
  {
    repo: 'reformerpilatesmalta.com',
    title: 'Reformer Pilates Malta',
    category: 'sites',
    kind: 'Fitness booking platform',
    stack: ['Next.js', 'TypeScript', 'Firebase'],
    siteUrl: 'https://reformerpilatesmalta.com',
  },
  {
    repo: 'bugunneyiyelim.com',
    title: 'What Eat Today',
    category: 'apps',
    kind: 'Food discovery app',
    stack: ['Web App', 'Responsive UI', 'Vercel'],
    siteUrl: 'https://www.todayweeat.com/',
    siteLabel: 'TODAYWEEAT.COM',
  },
  {
    repo: 'mybabyshire.com',
    title: 'MyBabyShire',
    category: 'commerce',
    kind: 'Baby e-commerce platform',
    stack: ['React', 'Vite', 'Prisma', 'Express'],
    siteUrl: 'https://mybabyshire.com',
  },
  {
    repo: 'xxl-cafe-o-co.',
    title: 'XXL Cafe & Co.',
    category: 'commerce',
    kind: 'Coffee commerce website',
    stack: ['React', 'Commerce UI', 'Vercel'],
    siteUrl: 'https://xxl-cafe-o-co.vercel.app',
    githubUrl: 'https://github.com/omeryigitler/xxl-cafe-o-co.',
  },
  {
    repo: 'Japanese-Bakery',
    title: 'Japanese Bakery',
    category: 'commerce',
    kind: 'Editorial food e-commerce',
    stack: ['React', 'Interaction', 'Vercel'],
    siteUrl: 'https://japanese-bakery.vercel.app',
    siteLabel: 'JAPANESE-BAKERY.VERCEL.APP',
    githubUrl: 'https://github.com/omeryigitler/Japanese-Bakery',
  },
  {
    repo: 'dawlstudio.com',
    title: 'Dawl Studio',
    category: 'sites',
    kind: 'Creative studio commerce platform',
    stack: ['React', 'Vite', 'Supabase', 'Stripe'],
    siteUrl: 'https://dawlstudio.com',
  },
  {
    repo: 'builtwithseyhan.com',
    title: 'Built With Seyhan',
    category: 'sites',
    kind: 'Fitness coaching platform',
    stack: ['Next.js', 'TypeScript', 'Supabase', 'Tailwind'],
    siteUrl: 'https://builtwithseyhan.com',
  },
  {
    repo: 'yasemin-ozgan',
    title: 'Elena Moreau',
    category: 'sites',
    kind: 'Luxury real estate website',
    stack: ['React', 'TypeScript', 'Motion', 'Vercel'],
    siteUrl: 'https://elena-real-estate.vercel.app',
  },
  {
    repo: 'muhasebe',
    title: 'Accounting Studio',
    category: 'apps',
    kind: 'Accounting / calculator website',
    stack: ['React', 'Vite', 'GSAP', 'Tailwind'],
    siteUrl: 'https://muhasebe-delta-virid.vercel.app',
    siteLabel: 'MUHASEBE-DELTA-VIRID.VERCEL.APP',
    githubUrl: 'https://github.com/omeryigitler/muhasebe',
  },
  {
    repo: 'mybabyshire-archive',
    title: 'MyBabyShire Archive',
    category: 'commerce',
    kind: 'Legacy baby commerce experience',
    stack: ['React', 'Commerce UI', 'Vercel'],
    siteUrl: 'https://mybabyshire-archive.vercel.app',
    siteLabel: 'MYBABYSHIRE-ARCHIVE.VERCEL.APP',
  },
  {
    repo: 'verdant-nyc---four-seasons-landscapes',
    title: 'Verdant NYC — Four Seasons Landscapes',
    category: 'sites',
    kind: 'Landscape studio website',
    stack: ['React', 'Responsive UI', 'Vercel'],
    siteUrl: 'https://verdant-nyc-four-seasons-landscapes.vercel.app',
    siteLabel: 'VERCEL / VERDANT NYC',
  },
  {
    repo: 'parfum',
    title: 'L\'Essence',
    category: 'commerce',
    kind: 'Fragrance e-commerce',
    stack: ['React', 'Commerce UI', 'Vercel'],
    siteUrl: 'https://parfum-eta.vercel.app',
  },
  {
    repo: 'the-maltese-bean',
    title: 'The Maltese Bean',
    category: 'sites',
    kind: 'Hospitality / coffee website',
    stack: ['React', 'Responsive UI', 'Vercel'],
    siteUrl: 'https://the-maltese-bean.vercel.app',
    siteLabel: 'VERCEL / THE MALTESE BEAN',
  },
  {
    repo: 'cafe',
    title: 'Cafe',
    category: 'commerce',
    kind: 'Hospitality / commerce experience',
    stack: ['React', 'Motion', 'Vercel'],
    siteUrl: 'https://cafe-o-co.vercel.app',
    siteLabel: 'VERCEL / CAFE',
    githubUrl: 'https://github.com/omeryigitler/cafe',
  },
  {
    repo: 'Architecture-eCommerce-3D',
    title: 'Architecture eCommerce 3D',
    category: 'commerce',
    kind: '3D product commerce experience',
    stack: ['React', '3D Web', 'Interaction', 'Vercel'],
    siteUrl: 'https://architecture-e-commerce-3d.vercel.app',
    siteLabel: 'ARCHITECTURE-E-COMMERCE-3D.VERCEL.APP',
    githubUrl: 'https://github.com/omeryigitler/Architecture-eCommerce-3D',
  },
  {
    repo: 'nailstudio',
    title: 'Nail Studio',
    category: 'commerce',
    kind: 'Beauty / booking commerce',
    stack: ['React', 'Commerce UI', 'Vercel'],
    siteUrl: 'https://nailstudio-gamma.vercel.app',
  },
  {
    repo: 'module-page-v1',
    title: 'Module Page V1',
    category: 'tools',
    kind: 'SaaS module builder',
    stack: ['React', 'Vite', 'TypeScript', 'Supabase'],
    siteUrl: 'https://module-page-v1.vercel.app',
    siteLabel: 'VERCEL / MODULE PAGE',
  },
  {
    repo: 'core-engine-admin-panel',
    title: 'Core Engine Admin Panel',
    category: 'tools',
    kind: 'Admin / operations dashboard',
    stack: ['React', 'Vite', 'TypeScript', 'Recharts'],
    siteUrl: 'https://core-engine-admin-panel.vercel.app',
    siteLabel: 'VERCEL / CORE ENGINE',
  },
  {
    repo: 'olinkbu.com',
    title: 'Olinkbu',
    category: 'apps',
    kind: 'Link / profile web app',
    stack: ['Web App', 'Responsive UI', 'Vercel'],
    siteUrl: 'https://olinkbu.com',
  },
  {
    repo: 'date.omeryigitler.com',
    title: 'Date',
    category: 'apps',
    kind: 'Date utility app',
    stack: ['Web App', 'Interaction', 'Vercel'],
    siteUrl: 'https://date.omeryigitler.com',
  },
  {
    repo: 'berfinakbas.com',
    title: 'Berfin Akbaş',
    category: 'sites',
    kind: 'Personal portfolio website',
    stack: ['React', 'Interaction', 'Vercel'],
    siteUrl: 'https://berfinakbas-com.vercel.app',
    githubUrl: 'https://github.com/omeryigitler/berfinakbas.com',
  },
  {
    repo: 'Dashboard',
    title: 'Dashboard',
    category: 'tools',
    kind: 'Content / operations dashboard',
    stack: ['React', 'Vite', 'Express', 'TypeScript'],
    siteUrl: 'https://dashboard-dasboard.vercel.app',
    siteLabel: 'VERCEL / DASHBOARD',
    githubUrl: 'https://github.com/omeryigitler/Dashboard',
  },
  {
    repo: 'startpage',
    title: 'Startpage',
    category: 'sites',
    kind: 'Personal command dashboard',
    stack: ['Next.js', 'TypeScript', 'Neon', 'NextAuth'],
    siteUrl: 'https://start.omeryigitler.com',
    siteLabel: 'START.OMERYIGITLER.COM',
    githubUrl: 'https://github.com/omeryigitler/startpage',
  },
  {
    repo: 'ramazanda-malta.omeryigitler.com',
    title: 'Ramazanda Malta',
    category: 'apps',
    kind: 'Ramadan utility app',
    stack: ['Web App', 'Responsive UI', 'Vercel'],
    siteUrl: 'https://ramazanda-malta.omeryigitler.com',
  },
  {
    repo: 'atelier-couture-belgium',
    title: 'Atelier Couture Belgium',
    category: 'sites',
    kind: 'Fashion / couture website',
    stack: ['React', 'TypeScript', 'Vercel'],
    siteUrl: 'https://atelier-couture-belgium.vercel.app',
    siteLabel: 'VERCEL / ATELIER COUTURE',
  },
  {
    repo: 'full-stack',
    title: 'Full Stack',
    category: 'tools',
    kind: 'Full-stack development prototype',
    stack: ['Frontend', 'Backend', 'API'],
  },
  {
    repo: 'finance-agent-browser',
    title: 'Finance Agent Browser',
    category: 'tools',
    kind: 'Finance intelligence dashboard',
    stack: ['Python', 'FastAPI', 'Neon', 'Vercel'],
  },
  {
    repo: 'GymApp',
    title: 'Gym App',
    category: 'apps',
    kind: 'Workout tracking product',
    stack: ['Web App', 'TypeScript', 'Vercel'],
  },
  {
    repo: 'kedi',
    title: 'Cat',
    category: 'experiments',
    kind: 'Creative interaction experiment',
    stack: ['Interaction', 'Motion', 'Frontend'],
    githubUrl: 'https://github.com/omeryigitler/kedi',
  },
  {
    repo: '-Property-Management',
    title: 'Property Management',
    category: 'apps',
    kind: 'Property management app',
    stack: ['Application UI', 'Data', 'Frontend'],
    githubUrl: 'https://github.com/omeryigitler/-Property-Management',
  },
  {
    repo: 'Portfolio',
    title: 'Portfolio',
    category: 'sites',
    kind: 'Portfolio design system',
    stack: ['React', 'TypeScript', 'Vite', 'GSAP'],
    githubUrl: 'https://github.com/omeryigitler/Portfolio',
  },
];
  const propertyManagement = {
    repo: '-Property-Management',
    title: 'Property Management',
    category: 'apps',
    kind: 'Short-let property management and finance dashboard',
    stack: ['React', 'TypeScript', 'Vite', 'Tailwind CSS', 'Zustand'],
    siteUrl: 'https://property-management-swart-rho.vercel.app',
    githubUrl: 'https://github.com/omeryigitler/-Property-Management',
    previewUrl: null,
  };
  const data = window.OMER_ARCHIVE_DATA || {};
  const catalog = Array.isArray(data.projects) && data.projects.length ? data.projects : fallbackProjects;
  const hasProperty = catalog.some(project => project.repo === propertyManagement.repo);
  const projects = hasProperty
    ? catalog.map(project => project.repo === propertyManagement.repo ? { ...project, ...propertyManagement } : project)
    : [...catalog, propertyManagement];
  const filters = Array.isArray(data.filters) && data.filters.length ? data.filters : fallbackFilters;
  const params = new URLSearchParams(window.location.search);
  const allowed = new Set(filters.map((item) => item.value));
  let query = params.get('q') || '';
  let filter = allowed.has(params.get('filter')) ? params.get('filter') : 'all';

  const searchIcon = `<svg class="archive-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.8"></circle><path d="m16.2 16.2 4.1 4.1"></path></svg>`;
  const leftIcon = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"></path><path d="m11 6-6 6 6 6"></path></svg>`;
  const upIcon = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"></path><path d="M7 7h10v10"></path></svg>`;
  const closeIcon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"></path></svg>`;

  function esc(v=''){return String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;')}
  function displayUrl(url=''){return String(url).replace(/^https?:\/\//,'').replace(/^www\./,'').replace(/\/$/,'')}
  function previewName(repo=''){return repo.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')}
  function previewUrl(repo=''){return `https://raw.githubusercontent.com/omeryigitler/Portfolio/main/public/project-previews/${previewName(repo)}.png`}
  function githubFallback(repo=''){return `https://github.com/omeryigitler/${repo}`}
  function syncUrl(){const p=new URLSearchParams();if(filter!=='all')p.set('filter',filter);if(query.trim())p.set('q',query.trim());history.replaceState(null,'',`${location.pathname}${p.toString()?`?${p}`:''}`)}
  function getResults(){const q=query.trim().toLowerCase();return projects.filter((p)=>(filter==='all'||p.category===filter)&&(!q||p.title.toLowerCase().includes(q)||p.repo.toLowerCase().includes(q)||p.category.toLowerCase().includes(q)||p.kind.toLowerCase().includes(q)||(p.stack||[]).some((s)=>s.toLowerCase().includes(q))))}

  function card(project,index){
    const repositoryUrl=project.githubUrl||githubFallback(project.repo);const targetUrl=project.siteUrl||repositoryUrl;const live=Boolean(project.siteUrl);const label=live?(project.siteLabel||displayUrl(project.siteUrl)):`github / omeryigitler / ${project.repo}`;const purl=project.previewUrl === null ? null : (project.previewUrl || previewUrl(project.repo));
    return `<a class="archive-card${live?' has-live':' no-live'}" data-repo="${esc(project.repo)}" href="${esc(targetUrl)}" target="_blank" rel="noreferrer">
      ${live&&purl?`<div class="archive-card-preview" aria-hidden="true"><img data-preview-img loading="lazy" decoding="async" src="${esc(purl)}" alt=""></div><div class="archive-card-cover" aria-hidden="true"></div>`:''}
      <div class="archive-card-content">
        <div class="archive-card-top"><span>${String(index+1).padStart(2,'0')}</span><span>${esc(project.category)}</span></div>
        <div class="archive-card-main"><h2 class="archive-card-title">${esc(project.title)}</h2><p class="archive-card-url">${esc(label)}</p>
          ${live&&purl?`<div class="archive-card-mobile-preview"><span class="preview-placeholder" aria-hidden="true">Project preview</span><img data-mobile-preview src="${esc(purl)}" alt="" loading="lazy" decoding="async"></div>`:''}
          <div class="archive-card-meta"><div class="archive-card-meta-row"><span>PROJECT</span><span>${esc(project.kind)}</span></div><div class="archive-card-meta-row"><span>STACK</span><span>${esc((project.stack||[]).join(' · '))}</span></div></div>
        </div>
        <div class="archive-card-bottom"><span>${project.siteLabel === 'DESIGN PREVIEW' ? 'DESIGN PREVIEW' : live ? 'LIVE PROJECT' : 'REPOSITORY'}</span><span>${project.siteLabel === 'DESIGN PREVIEW' ? 'OPEN PREVIEW' : live ? 'LIVE SITE' : 'GITHUB'} ${upIcon}</span></div>
      </div>
    </a>`;
  }

  function render(){
    const results=getResults();const grid=root.querySelector('[data-archive-grid]');const count=root.querySelector('[data-result-count]');if(count)count.textContent=`${String(results.length).padStart(2,'0')} RESULTS`;if(!grid)return;
    grid.innerHTML=results.length?results.map(card).join(''):'<div class="archive-empty"><p>No matching projects.</p><button type="button" class="project-finder-chip" data-reset-search>Clear search and filters</button></div>';
    grid.querySelectorAll('.archive-card.has-live').forEach((cardEl)=>{
      const img=cardEl.querySelector('[data-preview-img]');const mobile=cardEl.querySelector('[data-mobile-preview]');
      const mark=()=>{cardEl.classList.remove('preview-failed');cardEl.classList.add('preview-loaded')};const fail=()=>{if ([img,mobile].some(image=>image&&image.naturalWidth)) return;cardEl.classList.remove('preview-loaded');cardEl.classList.add('preview-failed')};
      if(img){if(img.complete){if(img.naturalWidth)mark();else fail();}img.addEventListener('load',mark,{once:true});img.addEventListener('error',fail,{once:true})}
      if(mobile){if(mobile.complete){if(mobile.naturalWidth)mark();else fail();}mobile.addEventListener('load',mark,{once:true});mobile.addEventListener('error',fail,{once:true})}
    });
    grid.querySelector('[data-reset-search]')?.addEventListener('click', () => {
      query=''; filter='all'; input.value=''; clear.style.display='none';
      root.querySelectorAll('[data-filter]').forEach(button => {
        const active=button.dataset.filter==='all'; button.classList.toggle('is-active',active); button.setAttribute('aria-pressed',active);
      });
      syncUrl(); render(); input.focus();
    });
    setupMobilePreview();
  }

  let previewObserver;
  const mobileMedia = matchMedia('(max-width:767px)');
  function setupMobilePreview(){
    previewObserver?.disconnect();
    const cards = [...root.querySelectorAll('.archive-card.has-live')];
    cards.forEach(card => card.classList.remove('mobile-preview-active'));
    if (!mobileMedia.matches) return;
    if (!('IntersectionObserver' in window)) { cards.forEach(card => card.classList.add('mobile-preview-active')); return; }
    const visible = new Set();
    previewObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => entry.isIntersecting ? visible.add(entry.target) : visible.delete(entry.target));
      const nearest = [...visible].sort((a,b) => {
        const distance = card => { const rect = card.getBoundingClientRect(); return Math.abs(rect.top + rect.height / 2 - innerHeight / 2); };
        return distance(a) - distance(b);
      })[0];
      cards.forEach(card => card.classList.toggle('mobile-preview-active', card === nearest));
    }, {rootMargin:'-28% 0px -28% 0px', threshold:.01});
    cards.forEach(card => previewObserver.observe(card));
  }
  mobileMedia.addEventListener('change', setupMobilePreview);

  root.className='projects-page-archive';
  root.innerHTML=`<div class="archive-shell">
    <header class="archive-header"><div class="archive-header-left archive-status" aria-label="Project archive status"><span class="archive-prompt">$</span><span class="archive-status-key">project archive</span><span class="archive-status-arrow">→</span><strong>${String(projects.length).padStart(2,'0')} projects indexed</strong><span class="archive-status-cursor" aria-hidden="true"></span></div><a class="archive-back" href="/">${leftIcon} BACK HOME</a></header>
    <div class="archive-intro"><p class="archive-eyebrow">EVERYTHING I’VE BUILT / SHIPPED / TESTED</p><h1 class="archive-title"><span class="line-soft">All projects.</span><span class="line-soft">Experiments</span><span class="line-soft">&amp; tools<span class="accent">.</span></span></h1></div>
    <div class="archive-controls"><div class="archive-search">${searchIcon}<input type="search" autocomplete="off" spellcheck="false" class="archive-search-input" data-archive-input value="${esc(query)}" placeholder="Search all projects..." aria-label="Search project archive"><div class="archive-search-right"><span data-result-count role="status" aria-live="polite" aria-atomic="true">${String(projects.length).padStart(2,'0')} RESULTS</span><button class="archive-clear" data-clear type="button" aria-label="Clear search" style="display:${query?'grid':'none'}">${closeIcon}</button></div></div><div class="archive-filter-row">${filters.map(item=>`<button class="project-finder-chip${item.value===filter?' is-active':''}" type="button" aria-pressed="${item.value===filter}" data-filter="${item.value}">${item.label}</button>`).join('')}</div></div>
    <div class="archive-grid" data-archive-grid></div>
  </div>`;

  const input=root.querySelector('[data-archive-input]');const clear=root.querySelector('[data-clear]');
  input?.addEventListener('input',()=>{query=input.value||'';if(clear)clear.style.display=query?'grid':'none';syncUrl();render()});
  clear?.addEventListener('click',()=>{query='';input.value='';clear.style.display='none';syncUrl();render();input.focus()});
  root.querySelectorAll('[data-filter]').forEach((button)=>button.addEventListener('click',()=>{filter=button.dataset.filter||'all';root.querySelectorAll('[data-filter]').forEach(b=>{b.classList.toggle('is-active',b===button);b.setAttribute('aria-pressed',b===button)});syncUrl();render()}));
  render();
})();

