/* ==========================================================================
   Advanced Analytics Dashboard – Interactive Logic & Charts
   Matches ASPIRE SaaS Light Theme
   ========================================================================== */

let dailyChart, riskChart, histogramChart, weekdayChart, monthlyChart;
let latestData = null;
let activeGroupTab = 'class';
let activeRiskFilter = 'all';
let searchTerm = '';
let sortState = { key: 'pct', dir: 'asc' };

const PALETTE = {
    primary: '#4f46e5',
    accent: '#8b5cf6',
    success: '#10b981',
    info: '#0ea5e9',
    warning: '#f59e0b',
    orange: '#f97316',
    danger: '#ef4444',
    slate: '#64748b',
    grid: 'rgba(15, 23, 42, 0.06)',
    track: '#e2e8f0',
};

const RISK_META = {
    low:      { label: 'Low',      color: '#10b981', desc: '≥ 90%' },
    medium:   { label: 'Medium',   color: '#eab308', desc: '75–89%' },
    high:     { label: 'High',     color: '#f97316', desc: '60–74%' },
    critical: { label: 'Critical', color: '#ef4444', desc: '< 60%' },
};

document.addEventListener('DOMContentLoaded', () => {
    configureChartDefaults();
    loadFilters();
    bindEvents();
    fetchDashboardData();
});

function configureChartDefaults() {
    if (!window.Chart) return;
    Chart.defaults.font.family = "'Inter', system-ui, -apple-system, sans-serif";
    Chart.defaults.color = PALETTE.slate;
    Chart.defaults.plugins.tooltip.backgroundColor = '#0f172a';
    Chart.defaults.plugins.tooltip.titleColor = '#f8fafc';
    Chart.defaults.plugins.tooltip.bodyColor = '#e2e8f0';
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 8;
    Chart.defaults.plugins.tooltip.displayColors = true;
}

function bindEvents() {
    ['filterBatch', 'filterYear', 'filterDept'].forEach(id => {
        document.getElementById(id).addEventListener('change', onFilterChange);
    });

    document.getElementById('resetBtn').addEventListener('click', () => {
        document.getElementById('filterBatch').value = '';
        document.getElementById('filterYear').value = '';
        document.getElementById('filterDept').value = '';
        onFilterChange();
    });

    document.getElementById('refreshBtn').addEventListener('click', () => {
        const icon = document.getElementById('refreshIcon');
        icon.classList.add('aa-spin');
        fetchDashboardData().finally(() => {
            setTimeout(() => icon.classList.remove('aa-spin'), 350);
        });
    });

    // Group Breakdown tabs
    document.getElementById('tabClassBtn').addEventListener('click', () => switchGroupTab('class'));
    document.getElementById('tabDeptBtn').addEventListener('click', () => switchGroupTab('department'));

    // Risk filter pills
    document.getElementById('riskFilterPills').addEventListener('click', (e) => {
        const btn = e.target.closest('.aa-filter-pill');
        if (!btn) return;
        activeRiskFilter = btn.dataset.risk;
        document.querySelectorAll('.aa-filter-pill').forEach(p => p.classList.toggle('active', p === btn));
        if (latestData) renderRiskTable(latestData.risk.all_students || latestData.risk.students || []);
    });

    // Search
    document.getElementById('studentSearch').addEventListener('input', (e) => {
        searchTerm = e.target.value.trim().toLowerCase();
        if (latestData) renderRiskTable(latestData.risk.all_students || latestData.risk.students || []);
    });

    // Sortable headers
    document.querySelectorAll('.aa-table thead th.sortable').forEach(th => {
        th.addEventListener('click', () => {
            const key = th.dataset.sort;
            if (sortState.key === key) {
                sortState.dir = sortState.dir === 'asc' ? 'desc' : 'asc';
            } else {
                sortState = { key, dir: key === 'name' ? 'asc' : 'asc' };
            }
            if (latestData) renderRiskTable(latestData.risk.all_students || latestData.risk.students || []);
        });
    });
}

function switchGroupTab(tab) {
    activeGroupTab = tab;
    document.getElementById('tabClassBtn').classList.toggle('active', tab === 'class');
    document.getElementById('tabDeptBtn').classList.toggle('active', tab === 'department');
    if (latestData) renderGroupTable(latestData);
}

async function loadFilters() {
    try {
        const res = await fetch('/api/advanced-analytics/filters');
        const json = await res.json();
        if (json.success) {
            populateSelect('filterBatch', json.data.batches || []);
            populateSelect('filterYear', json.data.years || [], v => `Year ${v}`);
            populateSelect('filterDept', json.data.departments || []);
        }
    } catch (err) {
        console.error('Error loading filters', err);
    }
}

function populateSelect(id, items, labelFn) {
    const select = document.getElementById(id);
    const first = select.options[0];
    select.innerHTML = '';
    select.appendChild(first);
    items.forEach(item => {
        const opt = document.createElement('option');
        opt.value = item;
        opt.textContent = labelFn ? labelFn(item) : item;
        select.appendChild(opt);
    });
}

function buildQueryParams() {
    const params = new URLSearchParams();
    const batch = document.getElementById('filterBatch').value;
    const year = document.getElementById('filterYear').value;
    const dept = document.getElementById('filterDept').value;
    if (batch) params.set('batch', batch);
    if (year) params.set('year', year);
    if (dept) params.set('department', dept);
    return params;
}

function updateScopeAndExport(params) {
    const qs = params.toString();
    document.getElementById('exportBtn').href = qs
        ? `/api/advanced-analytics/export?${qs}`
        : '/api/advanced-analytics/export';

    const parts = [];
    if (params.get('batch')) parts.push(`Batch: ${params.get('batch')}`);
    if (params.get('year')) parts.push(`Year ${params.get('year')}`);
    if (params.get('department')) parts.push(params.get('department'));

    const pill = document.getElementById('scopePill');
    pill.innerHTML = `<i class="bi bi-funnel-fill"></i> ${esc(parts.length ? parts.join(' · ') : 'All Students')}`;
}

function onFilterChange() {
    const params = buildQueryParams();
    updateScopeAndExport(params);
    fetchDashboardData();
}

async function fetchDashboardData() {
    const params = buildQueryParams();
    updateScopeAndExport(params);

    const loadingEl = document.getElementById('loadingIndicator');
    const contentEl = document.getElementById('dashboardContent');
    const errorEl = document.getElementById('errorBanner');

    loadingEl.classList.remove('d-none');
    contentEl.classList.add('opacity-50');
    errorEl.classList.add('d-none');

    try {
        const qs = params.toString();
        const res = await fetch(qs ? `/api/advanced-analytics/dashboard?${qs}` : '/api/advanced-analytics/dashboard');
        const json = await res.json();

        if (!res.ok || !json.success) {
            latestData = null;
            contentEl.classList.add('d-none');
            document.getElementById('errorMessage').textContent = json.message || 'No matching data for these filters.';
            errorEl.classList.remove('d-none');
            return;
        }

        contentEl.classList.remove('d-none');
        latestData = json.data;
        renderDashboard(json.data);
    } catch (err) {
        console.error('Error fetching dashboard data', err);
        contentEl.classList.add('d-none');
        document.getElementById('errorMessage').textContent = 'Could not load analytics data. Please try again.';
        errorEl.classList.remove('d-none');
    } finally {
        loadingEl.classList.add('d-none');
        contentEl.classList.remove('opacity-50');
    }
}

function renderDashboard(data) {
    renderKPIs(data.kpis, data.statistics || {}, data.risk.categories || {});
    renderStatsStrip(data.statistics || {});
    renderInsightList('insightsList', data.insights || [], 'info', 'bi-lightbulb-fill');
    renderInsightList('predictionsList', data.predictions || [], 'forecast', 'bi-graph-up-arrow');
    renderCharts(data);
    renderGroupTable(data);
    updateRiskPillCounts(data.risk.categories || {}, data.kpis.total_students);
    renderRiskTable(data.risk.all_students || data.risk.students || []);
    renderLeaderboard('topLeaderboard', (data.leaderboard && data.leaderboard.top) || [], false);
    renderLeaderboard('bottomLeaderboard', (data.leaderboard && data.leaderboard.bottom) || [], true);
}

function renderKPIs(kpis, stats, riskCats) {
    document.getElementById('kpiTotal').textContent = kpis.total_students;
    document.getElementById('kpiWorkingDays').textContent =
        `${kpis.working_days} ${kpis.working_days === 1 ? 'session' : 'sessions'}`;
    document.getElementById('kpiTotalPresents').textContent =
        `${kpis.total_presents ?? 0} total check-ins recorded`;

    const attPct = kpis.overall_attendance_pct ?? 0;
    document.getElementById('kpiAttPct').textContent = `${attPct}%`;
    const attBar = document.getElementById('kpiAttBar');
    attBar.style.width = `${Math.min(100, Math.max(0, attPct))}%`;
    attBar.style.background = attPct >= 85
        ? 'linear-gradient(90deg,#10b981,#059669)'
        : attPct >= 75
            ? 'linear-gradient(90deg,#0ea5e9,#4f46e5)'
            : 'linear-gradient(90deg,#f97316,#ef4444)';

    const trendPill = document.getElementById('kpiTrendPill');
    const dir = stats.trend_direction || 'stable';
    const delta = stats.trend_delta_pct || 0;
    trendPill.className = `aa-trend-pill aa-trend-${dir}`;
    if (dir === 'up') {
        trendPill.innerHTML = `<i class="bi bi-arrow-up-right"></i> +${Math.abs(delta)} pp`;
    } else if (dir === 'down') {
        trendPill.innerHTML = `<i class="bi bi-arrow-down-right"></i> -${Math.abs(delta)} pp`;
    } else {
        trendPill.innerHTML = `<i class="bi bi-dash"></i> Stable`;
    }

    document.getElementById('kpiPresent').textContent = kpis.present_today;
    document.getElementById('kpiAbsentPill').textContent = `${kpis.absent_today} absent`;
    document.getElementById('kpiLateMeta').textContent =
        `${kpis.late_today} late ${kpis.late_today === 1 ? 'arrival' : 'arrivals'} today`;

    const atRisk = kpis.at_risk_count ?? ((riskCats.high || 0) + (riskCats.critical || 0));
    const atRiskPct = kpis.at_risk_rate_pct ?? (kpis.total_students ? Math.round((atRisk / kpis.total_students) * 1000) / 10 : 0);
    document.getElementById('kpiAtRisk').textContent = atRisk;
    const atRiskPill = document.getElementById('kpiAtRiskPct');
    atRiskPill.textContent = `${atRiskPct}%`;
    atRiskPill.className = `aa-trend-pill ${atRisk > 0 ? 'aa-trend-down' : 'aa-trend-up'}`;
    document.getElementById('kpiRiskSplit').textContent =
        `${riskCats.critical || 0} critical · ${riskCats.high || 0} high risk`;
}

function renderStatsStrip(stats) {
    document.getElementById('statMean').textContent = stats.mean_pct != null ? `${stats.mean_pct}%` : '—';
    document.getElementById('statMedian').textContent = stats.median_pct != null ? `${stats.median_pct}%` : '—';
    document.getElementById('statStdDev').textContent = stats.std_dev_pct != null ? `±${stats.std_dev_pct}%` : '—';
    document.getElementById('statRange').textContent =
        stats.min_pct != null && stats.max_pct != null ? `${Math.round(stats.min_pct)}–${Math.round(stats.max_pct)}%` : '—';
    document.getElementById('statIQR').textContent =
        stats.q1_pct != null && stats.q3_pct != null ? `${Math.round(stats.q1_pct)}–${Math.round(stats.q3_pct)}%` : '—';
    document.getElementById('statPunctuality').textContent =
        stats.punctuality_rate_pct != null ? `${stats.punctuality_rate_pct}%` : '—';
    document.getElementById('statPunctualityHint').textContent =
        `${stats.on_time_count || 0} on-time · ${stats.late_count || 0} late`;
    document.getElementById('statConfidence').textContent =
        stats.avg_confidence_pct != null ? `${stats.avg_confidence_pct}%` : '—';
    document.getElementById('statDuration').textContent =
        stats.avg_duration_minutes != null ? `${stats.avg_duration_minutes}m` : '—';
}

function renderInsightList(id, items, variant, icon) {
    const ul = document.getElementById(id);
    ul.innerHTML = '';
    if (!items.length) {
        ul.innerHTML = `<li class="aa-insight-item"><i class="bi bi-info-circle text-muted"></i><span>Not enough session history yet to generate signals.</span></li>`;
        return;
    }
    items.forEach(text => {
        const li = document.createElement('li');
        li.className = `aa-insight-item aa-insight-item--${variant}`;
        li.innerHTML = `<i class="bi ${icon}"></i><span>${esc(text)}</span>`;
        ul.appendChild(li);
    });
}

function renderCharts(data) {
    destroyCharts();

    // 1. Daily Trend Combo Chart (Stacked Present/Absent + Rate % Line)
    const daily = (data.trends && data.trends.daily) || [];
    const ctxDaily = document.getElementById('dailyTrendChart').getContext('2d');
    dailyChart = new Chart(ctxDaily, {
        data: {
            labels: daily.map(d => d.date),
            datasets: [
                {
                    type: 'bar',
                    label: 'Present',
                    data: daily.map(d => d.present),
                    backgroundColor: 'rgba(16, 185, 129, 0.85)',
                    borderRadius: 6,
                    barPercentage: 0.65,
                    yAxisID: 'y',
                    stack: 'att',
                },
                {
                    type: 'bar',
                    label: 'Absent',
                    data: daily.map(d => d.absent),
                    backgroundColor: 'rgba(239, 68, 68, 0.25)',
                    borderColor: 'rgba(239, 68, 68, 0.5)',
                    borderWidth: 1,
                    borderRadius: 6,
                    barPercentage: 0.65,
                    yAxisID: 'y',
                    stack: 'att',
                },
                {
                    type: 'line',
                    label: 'Attendance Rate %',
                    data: daily.map(d => d.rate_pct ?? 0),
                    borderColor: PALETTE.primary,
                    backgroundColor: PALETTE.primary,
                    borderWidth: 2.5,
                    pointRadius: 4,
                    pointHoverRadius: 6,
                    tension: 0.35,
                    yAxisID: 'y1',
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8 } },
                tooltip: {
                    callbacks: {
                        label: (ctx) => ctx.dataset.yAxisID === 'y1'
                            ? `${ctx.dataset.label}: ${ctx.parsed.y}%`
                            : `${ctx.dataset.label}: ${ctx.parsed.y} students`
                    }
                }
            },
            scales: {
                x: { stacked: true, grid: { display: false }, ticks: { maxRotation: 35, font: { size: 11 } } },
                y: {
                    stacked: true,
                    beginAtZero: true,
                    grid: { color: PALETTE.grid },
                    ticks: { precision: 0 },
                    title: { display: true, text: 'Students', font: { size: 11 } }
                },
                y1: {
                    position: 'right',
                    min: 0,
                    max: 100,
                    grid: { drawOnChartArea: false },
                    ticks: { callback: (v) => `${v}%` },
                    title: { display: true, text: 'Rate %', font: { size: 11 } }
                }
            }
        }
    });

    // 2. Risk Distribution Donut
    const cats = (data.risk && data.risk.categories) || {};
    const riskOrder = ['low', 'medium', 'high', 'critical'];
    const totalStudents = data.kpis.total_students || 0;
    document.getElementById('riskDonutTotal').textContent = totalStudents;

    const ctxRisk = document.getElementById('riskDonutChart').getContext('2d');
    riskChart = new Chart(ctxRisk, {
        type: 'doughnut',
        data: {
            labels: riskOrder.map(k => `${RISK_META[k].label} (${RISK_META[k].desc})`),
            datasets: [{
                data: riskOrder.map(k => cats[k] || 0),
                backgroundColor: riskOrder.map(k => RISK_META[k].color),
                borderColor: '#ffffff',
                borderWidth: 3,
                hoverOffset: 6,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '70%',
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => {
                            const val = ctx.parsed;
                            const pct = totalStudents ? Math.round((val / totalStudents) * 100) : 0;
                            return ` ${val} students (${pct}%)`;
                        }
                    }
                }
            }
        }
    });

    const legendEl = document.getElementById('riskLegend');
    legendEl.innerHTML = riskOrder.map(k => {
        const count = cats[k] || 0;
        const pct = totalStudents ? Math.round((count / totalStudents) * 100) : 0;
        return `
            <div class="aa-legend-item">
                <span><span class="aa-legend-dot" style="background:${RISK_META[k].color}"></span>${RISK_META[k].label}</span>
                <strong>${count} <span class="text-muted fw-normal">(${pct}%)</span></strong>
            </div>
        `;
    }).join('');

    // 3. Attendance Distribution Histogram
    const bins = (data.risk && data.risk.histogram) || [];
    const ctxHist = document.getElementById('histogramChart').getContext('2d');
    histogramChart = new Chart(ctxHist, {
        type: 'bar',
        data: {
            labels: bins.map(b => b.label),
            datasets: [{
                label: 'Students',
                data: bins.map(b => b.count),
                backgroundColor: bins.map(b => b.color),
                borderRadius: 6,
                barPercentage: 0.72,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: (ctx) => ` ${ctx.parsed.y} students` } }
            },
            scales: {
                x: { grid: { display: false }, ticks: { font: { size: 10.5 } } },
                y: { beginAtZero: true, grid: { color: PALETTE.grid }, ticks: { precision: 0 } }
            }
        }
    });

    // 4. Day-of-Week Pattern
    const dow = data.weekday_pattern || [];
    const maxDow = Math.max(...dow.map(d => d.attendance_pct), 0);
    const ctxDow = document.getElementById('weekdayChart').getContext('2d');
    weekdayChart = new Chart(ctxDow, {
        type: 'bar',
        data: {
            labels: dow.map(d => d.day),
            datasets: [{
                label: 'Avg Attendance %',
                data: dow.map(d => d.attendance_pct),
                backgroundColor: dow.map(d =>
                    d.sessions === 0 ? 'rgba(203, 213, 225, 0.5)' :
                    d.attendance_pct === maxDow && maxDow > 0 ? PALETTE.primary : 'rgba(14, 165, 233, 0.75)'
                ),
                borderRadius: 6,
                barPercentage: 0.65,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => {
                            const item = dow[ctx.dataIndex];
                            return item.sessions
                                ? ` ${item.attendance_pct}% avg (${item.sessions} ${item.sessions === 1 ? 'session' : 'sessions'})`
                                : ' No sessions recorded';
                        }
                    }
                }
            },
            scales: {
                x: { grid: { display: false } },
                y: { beginAtZero: true, max: 100, grid: { color: PALETTE.grid }, ticks: { callback: v => `${v}%` } }
            }
        }
    });

    // 5. Monthly Trend Area Line Chart
    const monthly = (data.trends && data.trends.monthly) || [];
    const ctxMonthly = document.getElementById('monthlyTrendChart').getContext('2d');
    const grad = ctxMonthly.createLinearGradient(0, 0, 0, 220);
    grad.addColorStop(0, 'rgba(16, 185, 129, 0.28)');
    grad.addColorStop(1, 'rgba(16, 185, 129, 0.01)');

    monthlyChart = new Chart(ctxMonthly, {
        type: 'line',
        data: {
            labels: monthly.map(d => d.month),
            datasets: [{
                label: 'Attendance Rate %',
                data: monthly.map(d => d.rate_pct ?? 0),
                borderColor: PALETTE.success,
                backgroundColor: grad,
                borderWidth: 2.5,
                fill: true,
                tension: 0.35,
                pointRadius: 5,
                pointBackgroundColor: '#fff',
                pointBorderColor: PALETTE.success,
                pointBorderWidth: 2.5,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => {
                            const item = monthly[ctx.dataIndex];
                            return ` ${ctx.parsed.y}% (${item.present} check-ins, ${item.days || 0} ${item.days === 1 ? 'day' : 'days'})`;
                        }
                    }
                }
            },
            scales: {
                x: { grid: { display: false } },
                y: { beginAtZero: true, max: 100, grid: { color: PALETTE.grid }, ticks: { callback: v => `${v}%` } }
            }
        }
    });
}

function destroyCharts() {
    [dailyChart, riskChart, histogramChart, weekdayChart, monthlyChart].forEach(c => {
        if (c) c.destroy();
    });
}

function pctBarColor(pct) {
    if (pct >= 90) return '#10b981';
    if (pct >= 75) return '#0ea5e9';
    if (pct >= 60) return '#f59e0b';
    return '#ef4444';
}

function renderGroupTable(data) {
    const thead = document.getElementById('groupTableHead');
    const tbody = document.getElementById('groupTableBody');
    tbody.innerHTML = '';

    if (activeGroupTab === 'department') {
        thead.innerHTML = `<tr><th>Department</th><th class="text-center">Students</th><th class="text-center">At Risk</th><th style="min-width:130px;">Attendance %</th></tr>`;
        const rows = data.department_data || [];
        if (!rows.length) {
            tbody.innerHTML = `<tr><td colspan="4" class="aa-empty"><i class="bi bi-building"></i>No department records available.</td></tr>`;
            return;
        }
        rows.forEach(d => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="fw-semibold text-dark">${esc(d.department)}</td>
                <td class="text-center">${d.total}</td>
                <td class="text-center">${d.at_risk > 0 ? `<span class="risk-badge risk-high">${d.at_risk}</span>` : '<span class="text-muted">0</span>'}</td>
                <td>
                    <div class="aa-pct-cell">
                        <div class="aa-progress flex-grow-1">
                            <div class="aa-progress-bar" style="width:${d.attendance_pct}%; background:${pctBarColor(d.attendance_pct)}"></div>
                        </div>
                        <span class="aa-pct-text">${d.attendance_pct}%</span>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });
    } else {
        thead.innerHTML = `<tr><th>Class</th><th class="text-center">Students</th><th class="text-center">Today</th><th style="min-width:130px;">Attendance %</th></tr>`;
        const rows = data.class_data || [];
        if (!rows.length) {
            tbody.innerHTML = `<tr><td colspan="4" class="aa-empty"><i class="bi bi-diagram-3"></i>No class records available.</td></tr>`;
            return;
        }
        rows.forEach(c => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="fw-semibold text-dark">${esc(c.label)}</td>
                <td class="text-center">${c.total}</td>
                <td class="text-center"><span class="badge rounded-pill bg-success-subtle text-success">${c.present_today}</span></td>
                <td>
                    <div class="aa-pct-cell">
                        <div class="aa-progress flex-grow-1">
                            <div class="aa-progress-bar" style="width:${c.attendance_pct}%; background:${pctBarColor(c.attendance_pct)}"></div>
                        </div>
                        <span class="aa-pct-text">${c.attendance_pct}%</span>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }
}

function updateRiskPillCounts(cats, total) {
    const labels = {
        all: `All (${total || 0})`,
        critical: `Critical (${cats.critical || 0})`,
        high: `High (${cats.high || 0})`,
        medium: `Medium (${cats.medium || 0})`,
        low: `Low (${cats.low || 0})`,
    };
    document.querySelectorAll('.aa-filter-pill').forEach(btn => {
        const key = btn.dataset.risk;
        if (labels[key]) btn.textContent = labels[key];
    });
}

function renderRiskTable(students) {
    const tbody = document.getElementById('riskTableBody');
    tbody.innerHTML = '';

    let filtered = [...students];
    if (activeRiskFilter !== 'all') {
        filtered = filtered.filter(s => s.risk === activeRiskFilter);
    }
    if (searchTerm) {
        filtered = filtered.filter(s =>
            (s.name || '').toLowerCase().includes(searchTerm) ||
            (s.id || '').toLowerCase().includes(searchTerm) ||
            (s.class_label || '').toLowerCase().includes(searchTerm)
        );
    }

    filtered.sort((a, b) => {
        const av = a[sortState.key];
        const bv = b[sortState.key];
        let cmp = 0;
        if (typeof av === 'string') cmp = av.localeCompare(bv || '');
        else cmp = (av ?? 0) - (bv ?? 0);
        return sortState.dir === 'asc' ? cmp : -cmp;
    });

    if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="aa-empty"><i class="bi bi-check2-circle"></i>No students match the selected filter.</td></tr>`;
        return;
    }

    filtered.forEach(s => {
        const tr = document.createElement('tr');
        const daysText = s.total_days != null ? `${s.presents}/${s.total_days}` : '—';
        tr.innerHTML = `
            <td class="fw-semibold text-dark">${esc(s.name)}</td>
            <td><span class="aa-id-chip">${esc(s.id)}</span></td>
            <td class="text-muted small">${esc(s.class_label || '—')}</td>
            <td class="text-center small text-muted">${daysText}</td>
            <td>
                <div class="aa-pct-cell">
                    <div class="aa-progress flex-grow-1">
                        <div class="aa-progress-bar" style="width:${s.pct}%; background:${pctBarColor(s.pct)}"></div>
                    </div>
                    <span class="aa-pct-text">${s.pct}%</span>
                </div>
            </td>
            <td><span class="risk-badge risk-${esc(s.risk)}">${esc(s.risk)}</span></td>
        `;
        tbody.appendChild(tr);
    });
}

function renderLeaderboard(containerId, items, isWarn) {
    const el = document.getElementById(containerId);
    el.innerHTML = '';
    if (!items.length) {
        el.innerHTML = `<div class="aa-empty"><i class="bi bi-people"></i>No student rankings available yet.</div>`;
        return;
    }
    items.slice(0, 6).forEach((s, idx) => {
        const initials = (s.name || '?').split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase();
        const rankClass = !isWarn && idx < 3 ? `aa-rank--${idx + 1}` : '';
        const row = document.createElement('div');
        row.className = 'aa-leader-row';
        row.innerHTML = `
            <span class="aa-rank ${rankClass}">${idx + 1}</span>
            <span class="aa-avatar ${isWarn ? 'aa-avatar--warn' : ''}">${esc(initials)}</span>
            <div class="aa-leader-info">
                <div class="aa-leader-name">${esc(s.name)}</div>
                <div class="aa-leader-sub">${esc(s.id)} · ${esc(s.class_label || '')}</div>
            </div>
            <div class="aa-leader-score">
                <div class="aa-leader-pct" style="color:${pctBarColor(s.pct)}">${s.pct}%</div>
                <div class="aa-progress mt-1" style="height:5px; min-width:64px;">
                    <div class="aa-progress-bar" style="width:${s.pct}%; background:${pctBarColor(s.pct)}"></div>
                </div>
            </div>
        `;
        el.appendChild(row);
    });
}

function esc(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
}
