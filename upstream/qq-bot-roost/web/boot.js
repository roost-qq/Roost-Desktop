// 自 web/app.js 拆分（原行号 9073-9105, 9267-9352, 9765-9770, 10105-10110, 10165-10167, 10937-11450）
// 面板启动与导航
import { $, $$ } from './dom.js';
import { loadBots } from './bots.js';
import { initTheme } from './appearance.js';
import { NAV_COMPACT_KEY, activateTab, applyNavPrefs, initTableLabels, initThemeColor, setGroupCollapsed, syncNav, tabButton } from './nav.js';
import { loadServices, pollStatus, statusIsFresh } from './pages-overview.js';
import { bindIntentsUI, loadConfig, setupNeeded, showSetup } from './pages-config.js';
import { applyPluginView, loadPluginPages } from './pages-plugins.js';
import { connectStream } from './pages-people.js';
import { initColumnToggle, initCommandPalette, initConfigNav, initDoctorMeter, initLoadingSkeleton, initPluginMore, initScrollBottom, initTableTools } from './p1.js';
/* ---------------- 启动 ---------------- */
export async function init() {
    initTheme();
    bindIntentsUI();
    await loadBots();
    const pages = loadPluginPages();
    const status = pollStatus();
    // 安全模式、主人和配置表单共用一次读取。只在打开配置页时读实例列表。
    if (location.hash !== '#config')
        loadConfig(false);
    if (setupNeeded())
        showSetup();
    // 普通页面不用等插件目录，动态链接必须先注册完页签。
    if (location.hash.startsWith('#page:'))
        await pages;
    const initial = location.hash.slice(1) || 'overview';
    activateTab(tabButton(initial) ? initial : 'overview', { startup: true });
    await status;
    connectStream();
    const services = $('#runtimeDetails');
    const refreshServices = () => {
        if (services?.open && !document.hidden && $('#tab-overview.active'))
            loadServices();
    };
    services?.addEventListener('toggle', refreshServices);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden)
            return;
        if (!statusIsFresh())
            pollStatus();
        refreshServices();
    });
    setInterval(() => {
        if (!document.hidden && !statusIsFresh())
            pollStatus();
    }, 5000);
    setInterval(refreshServices, 30000);
}
export function initNavChrome() {
    const nav = $('#mainNav');
    if (!nav)
        return;
    const embedded = document.documentElement.dataset.embedded === 'true';
    const toggle = $('#navToggle');
    const more = $('#navMore');
    const close = $('#navClose');
    const setOpen = (on) => {
        // 只挂当前档位对应的 class：同时挂两个，用户拖动窗口跨断点时会残留另一个形态
        const isPhone = window.matchMedia('(max-width: 720px)').matches;
        nav.classList.toggle('drawer-open', on && isPhone);
        nav.classList.toggle('expanded', on && !isPhone);
        if (toggle)
            toggle.setAttribute('aria-expanded', String(on));
        if (more)
            more.setAttribute('aria-expanded', String(on));
    };
    toggle?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (embedded) {
            setOpen(!nav.matches('.expanded, .drawer-open'));
            return;
        }
        if (window.matchMedia('(max-width: 720px)').matches) {
            // 手机：打开全量抽屉
            setOpen(!nav.classList.contains('drawer-open'));
        }
        else if (window.matchMedia('(min-width: 721px) and (max-width: 1023px)').matches) {
            // 平板：展开 / 收回 60px 图标条
            setOpen(!nav.classList.contains('expanded'));
        }
        else {
            // 桌面：收起 / 展开侧栏，记住选择
            const compact = !document.body.classList.contains('nav-compact');
            document.body.classList.toggle('nav-compact', compact);
            try {
                localStorage.setItem(NAV_COMPACT_KEY, compact ? '1' : '0');
            }
            catch { }
            toggle.setAttribute('aria-expanded', String(!compact));
            toggle.title = compact ? '展开侧栏' : '收起侧栏';
        }
    });
    // 分组标题点击 = 折叠 / 展开下级菜单（手风琴）
    $$('.app-nav .tab-parent').forEach((p) => {
        p.addEventListener('click', (e) => {
            e.stopPropagation();
            const g = p.closest('.tab-group');
            if (!g)
                return;
            // 手机抽屉是全量清单，分组一律摊开，点标题不做开合（免得点了没反应）
            if (nav.classList.contains('drawer-open'))
                return;
            // 桌面收起态下点分组图标 = 「我想看这一组」，直接展开侧栏并展开该组
            if (document.body.classList.contains('nav-compact')
                && window.matchMedia('(min-width: 1024px)').matches) {
                document.body.classList.remove('nav-compact');
                try {
                    localStorage.setItem(NAV_COMPACT_KEY, '0');
                }
                catch { }
                setGroupCollapsed(g, false);
                return;
            }
            /**
             * 平板图标条（721–1023）不跑手风琴：那一档折叠时只露图标，
             * 点图标的本意就是「把这组列出来」，所以直接把 240px 浮层拉起来、
             * 该组保持展开。再让它去 toggle 折叠状态，用户会看到浮层里只有标题。
             */
            if (window.matchMedia('(min-width: 721px) and (max-width: 1023px)').matches) {
                setGroupCollapsed(g, false);
                setOpen(true);
                return;
            }
            setGroupCollapsed(g, !g.classList.contains('group-collapsed'));
        });
    });
    more?.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpen(true);
    });
    close?.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !nav.matches('.expanded, .drawer-open'))
            return;
        setOpen(false);
        toggle?.focus();
    });
    // 初始化：先恢复偏好，再补一次外观同步（无 hash 时 activateTab 不会被调用）
    if (embedded) {
        document.addEventListener('click', (event) => {
            if (!nav.contains(event.target) && !toggle?.contains(event.target))
                setOpen(false);
        });
        // 跨过窄屏断点后，下次按新窗口尺寸重新展开。
        window.matchMedia('(max-width: 720px)').addEventListener?.('change', () => setOpen(false));
    }
    applyNavPrefs();
    applyPluginView();
    if (toggle) {
        toggle.title = embedded ? '全部功能' : document.body.classList.contains('nav-compact') ? '展开侧栏' : '收起侧栏';
        if (embedded)
            toggle.setAttribute('aria-label', '全部功能');
    }
    syncNav(location.hash.slice(1) || 'overview');
    initTableLabels();
    initThemeColor();
}
export function initP1() {
    initConfigNav();
    initCommandPalette();
    initColumnToggle();
}
export function initP2() {
    initDoctorMeter();
    initLoadingSkeleton();
    initScrollBottom();
    initTableTools();
}
export function initP18() {
    initPluginMore();
}
export function boot() {
    init();
    initNavChrome();
    initP1();
    initP2();
    initP18();
}
