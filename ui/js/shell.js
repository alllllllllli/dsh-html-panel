// Workspace controls use the same navigation and refresh handlers as pointer input.
// Only appearance preferences are stored; no user content or API responses enter the palette.
function initWorkspace() {
  const rail = $('#railToggle');
  const root = document.documentElement;
  const themeButtons = [...document.querySelectorAll('[data-theme-option]')];
  const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
  let choice;
  function setTheme(theme) {
    choice = themeButtons.some(b => b.dataset.themeOption === theme) ? theme : 'system';
    root.dataset.theme = choice === 'system' ? (darkMode.matches ? 'dark' : 'light') : choice;
    themeButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themeOption === choice)));
  }
  darkMode.addEventListener('change', () => setTheme(choice));
  $('#mobileTheme').addEventListener('click', () => {
    const modes = ['system', 'light', 'dark'];
    setTheme(modes[(modes.indexOf(choice) + 1) % modes.length]);
    restoreWrite('dshhp:theme', choice);
    toast('外观：' + themeButtons.find(b => b.dataset.themeOption === choice).title);
  });
  setTheme(restoreRead('dshhp:theme'));
  themeButtons.forEach(button => button.addEventListener('click', () => {
    setTheme(button.dataset.themeOption);
    restoreWrite('dshhp:theme', choice);
  }));
  function setRail(small) {
    document.body.classList.toggle('compact-rail', small);
    rail.setAttribute('aria-expanded', String(!small));
    rail.title = small ? '展开侧栏' : '收起侧栏';
    rail.setAttribute('aria-label', rail.title);
  }
  setRail(restoreRead('dshhp:rail') === 'compact');
  rail.addEventListener('click', () => {
    const compact = !document.body.classList.contains('compact-rail');
    setRail(compact);
    restoreWrite('dshhp:rail', compact ? 'compact' : 'expanded');
  });
  $('#welcomeRefresh').addEventListener('click', () => $('#refreshBtn').click());
  $('#welcomeTasks').addEventListener('click', () => setPage('tasks'));

  const details = $('#sessionDetails');
  details.addEventListener('click', () => {
    const show = $('#sessionBar').classList.toggle('expanded');
    details.setAttribute('aria-expanded', String(show));
    details.textContent = show ? '收起' : '详情';
  });

  const palette = $('#command');
  const input = $('#commandInput');
  const items = $('#commandItems');
  const commands = [...document.querySelectorAll('.nav-item[data-page]')].map(button => {
    const label = $('.nav-label', button).textContent.trim();
    button.title = label;
    button.setAttribute('aria-label', label);
    return { label, words: button.dataset.page, icon: $('svg', button), run: () => button.click() };
  });
  commands.push(
    { label: '刷新全部数据', words: 'refresh', icon: $('#refreshBtn svg'), run: () => $('#refreshBtn').click() },
    { label: '网络路线与 FRP', words: 'frp network', icon: $('.nav-item[data-page="settings"] svg'), run: () => {
      setPage('settings');
      $('#routeCard').scrollIntoView({block: 'start'});
    }},
    { label: '查看会话轨迹', words: 'trace', icon: $('#headHierBtn svg'), run: () => {
      setPage('butler');
      selectDialogueTab('trajectory');
    }}
  );
  let active = 0;
  function highlight(index) {
    const buttons = [...items.querySelectorAll('button')];
    if (!buttons.length) return;
    active = (index + buttons.length) % buttons.length;
    buttons.forEach((btn,i) => btn.classList.toggle('chosen', i === active));
    buttons[active].scrollIntoView({block:'nearest'});
  }
  function renderCommands() {
    const query = input.value.trim().toLowerCase();
    items.replaceChildren();
    for (const command of commands) {
      if (!(command.label + ' ' + command.words).toLowerCase().includes(query)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.append(command.icon.cloneNode(true), document.createTextNode(command.label));
      button.addEventListener('click', () => { palette.close(); command.run(); });
      items.append(button);
    }
    if (!items.childElementCount) items.textContent = '没有匹配的页面或操作';
    highlight(0);
  }
  function togglePalette() {
    if (palette.open) return palette.close();
    if (document.querySelector('dialog[open], [aria-modal="true"]:not([hidden])')) return;
    input.value = '';
    palette.showModal();
    renderCommands();
    input.focus();
  }
  $('#mobileCommand').addEventListener('click', togglePalette);
  $('#commandOpen').addEventListener('click', togglePalette);
  input.addEventListener('input', renderCommands);
  input.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      highlight(active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items.querySelector('.chosen')?.click();
    }
  });
  palette.addEventListener('keydown', e => { if (e.key === 'Escape') e.stopPropagation(); });
  palette.addEventListener('click', e => {
    if (e.target !== palette) return;
    const r = palette.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) palette.close();
  });
  document.addEventListener('keydown', e => {
    if (!e.defaultPrevented && !e.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePalette();
    }
  });
}
