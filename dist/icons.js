/* 全站共用一套线性图标：24 画布、1.75 描边、圆角端点。 */
(function () {
  'use strict';
  const paths = {
    today: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M8 3v3M16 3v3M3 9.5h18"/><path d="m8.5 15 2.2 2.2 4.3-4.4"/>',
    students: '<path d="M16 20.5v-1.8a3.6 3.6 0 0 0-3.6-3.6H7.2A3.6 3.6 0 0 0 3.6 18.7v1.8"/><circle cx="9.8" cy="7.4" r="3"/><path d="M20.4 20.5v-1.8a3.6 3.6 0 0 0-2.7-3.5"/><path d="M15.2 4.5a3 3 0 0 1 0 5.6"/>',
    timetable: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 4.5v16.5"/>',
    records: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4.5"/>',
    me: '<circle cx="12" cy="8" r="3.2"/><path d="M5.2 19.5a6.8 6.8 0 0 1 13.6 0"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    chart: '<path d="M4 19.5V5M4 19.5h16"/><path d="m7.5 15 3.5-4 2.8 2.2 4.7-5.7"/>',
    wallet: '<rect x="3" y="6.5" width="18" height="13" rx="2"/><path d="M3 10.5h18"/><path d="M16 14.5h2.2"/>',
    bell: '<path d="M6 16.5h12l-1.6-2.1V10a4.4 4.4 0 0 0-8.8 0v4.4z"/><path d="M10 18.8a2 2 0 0 0 4 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    arrow: '<path d="m9 5 7 7-7 7"/>',
    'chevron-left': '<path d="m15 5-7 7 7 7"/>',
    taught: '<circle cx="12" cy="12" r="8.5"/><path d="m8.2 12.2 2.6 2.6 5-5.2"/>',
    leave: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M8 3v3M16 3v3M3 9.5h18"/><path d="m9.5 13.2 5 5M14.5 13.2l-5 5"/>',
    makeup: '<path d="M20 12a8 8 0 1 1-2.2-5.5"/><path d="M20 4.5V9h-4.5"/>',
    stop: '<circle cx="12" cy="12" r="8.5"/><path d="M8 8.5 16 16"/>',
    holiday: '<circle cx="12" cy="12" r="3.4"/><path d="M12 3.2v2.1M12 18.7v2.1M3.2 12h2.1M18.7 12h2.1M5.6 5.6l1.5 1.5M16.9 16.9l1.5 1.5M18.4 5.6l-1.5 1.5M7.1 16.9l-1.5 1.5"/>',
    reschedule: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M8 3v3M16 3v3M3 9.5h18"/><path d="M8 15h8M13.5 12.5 16 15l-2.5 2.5"/>',
    alert: '<path d="M12 4 3.2 19.5h17.6L12 4z"/><path d="M12 9.5v4.2"/><circle cx="12" cy="16.4" r=".9" fill="currentColor" stroke="none"/>',
    repeat: '<path d="M17 3.5 20.5 7 17 10.5"/><path d="M4 11.5V9.2A3.2 3.2 0 0 1 7.2 6H20"/><path d="M7 20.5 3.5 17 7 13.5"/><path d="M20 12.5v2.3A3.2 3.2 0 0 1 16.8 18H4"/>',
    backup: '<path d="M12 4v10"/><path d="m8 10 4 4 4-4"/><path d="M5 19.5h14"/>',
    restore: '<path d="M12 16V6"/><path d="m8 10 4-4 4 4"/><path d="M5 19.5h14"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>',
    moon: '<path d="M20 14.6A7.8 7.8 0 0 1 9.4 4 6.6 6.6 0 1 0 20 14.6z"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.2h2"/>',
    copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M6 15.5V5.5h10"/>',
    more: '<circle cx="6" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.15" fill="currentColor" stroke="none"/>',
    period: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3.2v3.2M16 3.2v3.2"/><path d="M8 13.5h3.2M8 17h6"/>',
    user: '<circle cx="12" cy="8" r="3.2"/><path d="M5.2 19.5a6.8 6.8 0 0 1 13.6 0"/>',
    check: '<path d="m5 12.5 4.2 4.2L19 7.2"/>',
    home: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M8 3v3M16 3v3M3 9.5h18"/><path d="m8.5 15 2.2 2.2 4.3-4.4"/>',
    guide: '<path d="M6.5 4.5h8.2A3.3 3.3 0 0 1 18 7.8V19.5H8.4A2.4 2.4 0 0 0 6 17.1z"/><path d="M6.5 4.5v12.6"/><path d="M9.2 8.2h5.6M9.2 11.6h5.6"/>',
    cloud: '<path d="M7.5 18.5h9.5a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.2 9.4 3.8 3.8 0 0 0 7.5 18.5z"/>',
    shield: '<path d="M12 3.5 5 6.5v5.3c0 4.2 3 7.5 7 8.7 4-1.2 7-4.5 7-8.7V6.5z"/><path d="m9.2 12 2 2 3.8-4"/>',
    logout: '<path d="M14.5 4.5H7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7.5"/><path d="M10.5 12h9M16.5 9l3 3-3 3"/>',
    refresh: '<path d="M20 11a8 8 0 1 0 2 5.3"/><path d="M20 4.5V11h-6.5"/>',
    link: '<path d="M10 13.5a4 4 0 0 0 5.6.3l2.2-2.2a4 4 0 0 0-5.6-5.6l-1.2 1.2"/><path d="M14 10.5a4 4 0 0 0-5.6-.3l-2.2 2.2a4 4 0 0 0 5.6 5.6l1.2-1.2"/>'
  };
  paths.threshold = paths.bell;
  paths.chevron = paths.arrow;
  function icon(name) {
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || paths.today) + '</svg>';
  }
  window.icon = icon;
})();
