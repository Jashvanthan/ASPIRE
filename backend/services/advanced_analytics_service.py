"""
backend/services/advanced_analytics_service.py
----------------------------------------------
Service for handling aggregations, descriptive statistics, insights,
and forecasts for the Advanced Analytics Dashboard.
"""

import logging
import statistics
from typing import Dict, Any, List
from datetime import datetime, timezone
from collections import defaultdict
from sqlalchemy import func
from backend.database.db import db
from backend.models.attendance import Attendance
from backend.models.student import Student

logger = logging.getLogger(__name__)

WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _percentile(sorted_vals: List[float], p: float) -> float:
    """Linear-interpolated percentile (0..100) for a sorted non-empty list."""
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return float(sorted_vals[0])
    k = (len(sorted_vals) - 1) * (p / 100.0)
    lo = int(k)
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = k - lo
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * frac


def _plural(count: int, singular: str, plural: str = None) -> str:
    word = singular if count == 1 else (plural or singular + "s")
    return f"{count} {word}"


class AdvancedAnalyticsService:

    def _apply_filters(self, query, model, batch=None, year=None, department=None):
        if batch:
            query = query.filter(model.batch == batch)
        if year is not None:
            query = query.filter(model.year == year)
        if department:
            query = query.filter(model.department == department)
        return query

    def get_filters(self) -> Dict[str, List[Any]]:
        """Returns the unique batches, years, and departments for the dropdowns."""
        batches = [row[0] for row in db.session.query(Student.batch).distinct().all() if row[0]]
        years = [row[0] for row in db.session.query(Student.year).distinct().all() if row[0] is not None]
        departments = [row[0] for row in db.session.query(Student.department).distinct().all() if row[0]]
        return {
            "batches": sorted(batches) if batches else [],
            "years": sorted(years),
            "departments": sorted(departments),
        }

    def get_dashboard_data(self, batch: str = None, year: int = None, department: str = None) -> Dict[str, Any]:
        """Calculates all KPIs, statistical metrics, charts, and insights for active filters."""
        std_q = self._apply_filters(db.session.query(Student), Student, batch, year, department)
        att_q = self._apply_filters(db.session.query(Attendance), Attendance, batch, year, department)

        total_students = std_q.count()
        if total_students == 0:
            return {"error": "No students found for this filter."}

        today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

        # 1. KPIs
        working_days = att_q.with_entities(func.count(func.distinct(Attendance.date))).scalar() or 0
        total_presents = att_q.count()

        total_possible = total_students * working_days
        overall_attendance_pct = round((total_presents / total_possible * 100), 1) if total_possible > 0 else 0.0

        present_today = att_q.filter(Attendance.date == today_str).count()
        absent_today = max(0, total_students - present_today)
        late_today = att_q.filter(Attendance.date == today_str, Attendance.time > "09:00:00").count()

        # Punctuality, confidence, and session duration statistics across filtered attendance rows
        all_att_rows = att_q.with_entities(
            Attendance.date,
            Attendance.time,
            Attendance.confidence,
            Attendance.overall_confidence_score,
            Attendance.total_duration_seconds,
        ).all()

        on_time_count = sum(1 for r in all_att_rows if (r[1] or "") <= "09:00:00")
        late_count = len(all_att_rows) - on_time_count
        punctuality_rate_pct = round((on_time_count / len(all_att_rows) * 100), 1) if all_att_rows else 0.0

        conf_values = []
        duration_values = []
        for r in all_att_rows:
            conf_val = r[3] if r[3] is not None else r[2]
            if conf_val is not None:
                # Normalize 0..1 scale to percentage; keep 0..100 values as-is
                conf_values.append(float(conf_val) * 100.0 if float(conf_val) <= 1.0 else float(conf_val))
            if r[4] and r[4] > 0:
                duration_values.append(float(r[4]) / 60.0)

        avg_confidence_pct = round(statistics.mean(conf_values), 1) if conf_values else None
        avg_duration_minutes = round(statistics.mean(duration_values), 1) if duration_values else None

        # 2. Class-wise Analysis
        class_std_q = self._apply_filters(
            db.session.query(Student.year, Student.section, func.count(Student.id)),
            Student, batch, year, department
        ).group_by(Student.year, Student.section).all()

        class_att_q = self._apply_filters(
            db.session.query(Attendance.year, Attendance.section, func.count(Attendance.id)),
            Attendance, batch, year, department
        ).group_by(Attendance.year, Attendance.section).all()

        class_today_q = self._apply_filters(
            db.session.query(Attendance.year, Attendance.section, func.count(Attendance.id)),
            Attendance, batch, year, department
        ).filter(Attendance.date == today_str).group_by(Attendance.year, Attendance.section).all()

        class_att_map = {(r[0], r[1]): r[2] for r in class_att_q}
        class_today_map = {(r[0], r[1]): r[2] for r in class_today_q}

        class_data = []
        for y, sec, c_total in class_std_q:
            c_presents = class_att_map.get((y, sec), 0)
            c_possible = c_total * working_days
            c_pct = round((c_presents / c_possible * 100), 1) if c_possible > 0 else 0.0
            class_data.append({
                "label": f"Year {y}-{sec}",
                "year": y,
                "section": sec,
                "total": c_total,
                "total_presents": c_presents,
                "present_today": class_today_map.get((y, sec), 0),
                "attendance_pct": c_pct,
            })
        class_data.sort(key=lambda c: c["attendance_pct"], reverse=True)

        # 3. Student Risk Analysis & Distribution Stats
        student_att = self._apply_filters(
            db.session.query(Attendance.student_id, func.count(Attendance.id)),
            Attendance, batch, year, department
        ).group_by(Attendance.student_id).all()

        student_att_map = {r[0]: r[1] for r in student_att}

        risk_categories = {"low": 0, "medium": 0, "high": 0, "critical": 0}
        risk_students = []
        student_stats = []
        dept_student_counts = defaultdict(int)
        dept_present_counts = defaultdict(int)
        dept_today_counts = defaultdict(int)
        dept_risk_counts = defaultdict(int)

        today_present_ids = {
            r[0] for r in att_q.filter(Attendance.date == today_str).with_entities(Attendance.student_id).all()
        }

        students = std_q.all()
        for s in students:
            presents = student_att_map.get(s.student_id, 0)
            absents = max(0, working_days - presents)
            pct = round((presents / working_days * 100), 1) if working_days > 0 else 0.0

            if working_days == 0:
                risk = "low"
            elif pct < 60:
                risk = "critical"
            elif pct < 75:
                risk = "high"
            elif pct < 90:
                risk = "medium"
            else:
                risk = "low"

            risk_categories[risk] += 1

            dept_name = s.department or "Unassigned"
            dept_student_counts[dept_name] += 1
            dept_present_counts[dept_name] += presents
            if s.student_id in today_present_ids:
                dept_today_counts[dept_name] += 1
            if risk in ("high", "critical"):
                dept_risk_counts[dept_name] += 1

            s_data = {
                "name": s.full_name,
                "id": s.student_id,
                "department": dept_name,
                "class_label": f"Year {s.year}-{s.section}",
                "presents": presents,
                "absents": absents,
                "total_days": working_days,
                "pct": pct,
                "risk": risk,
            }
            student_stats.append(s_data)
            if risk in ("high", "critical"):
                risk_students.append(s_data)

        student_stats.sort(key=lambda x: (-x["pct"], x["name"]))
        risk_students.sort(key=lambda x: (x["pct"], x["name"]))
        leaderboard_top = student_stats[:10]
        leaderboard_bottom = sorted(student_stats, key=lambda x: (x["pct"], x["name"]))[:10]

        # Department breakdown
        department_data = []
        for dept_name, d_total in dept_student_counts.items():
            d_possible = d_total * working_days
            d_presents = dept_present_counts[dept_name]
            d_pct = round((d_presents / d_possible * 100), 1) if d_possible > 0 else 0.0
            department_data.append({
                "department": dept_name,
                "total": d_total,
                "present_today": dept_today_counts[dept_name],
                "at_risk": dept_risk_counts[dept_name],
                "attendance_pct": d_pct,
            })
        department_data.sort(key=lambda d: d["attendance_pct"], reverse=True)

        # Descriptive statistics on per-student attendance %
        pct_values = sorted(s["pct"] for s in student_stats) if working_days > 0 else []
        mean_pct = round(statistics.mean(pct_values), 1) if pct_values else 0.0
        median_pct = round(statistics.median(pct_values), 1) if pct_values else 0.0
        std_dev_pct = round(statistics.pstdev(pct_values), 1) if len(pct_values) >= 2 else 0.0
        min_pct = round(min(pct_values), 1) if pct_values else 0.0
        max_pct = round(max(pct_values), 1) if pct_values else 0.0
        q1_pct = round(_percentile(pct_values, 25), 1) if pct_values else 0.0
        q3_pct = round(_percentile(pct_values, 75), 1) if pct_values else 0.0

        # Attendance % Histogram bins
        bins = [
            {"label": "0–20%", "min": 0, "max": 20, "count": 0, "color": "#dc2626"},
            {"label": "20–40%", "min": 20, "max": 40, "count": 0, "color": "#ef4444"},
            {"label": "40–60%", "min": 40, "max": 60, "count": 0, "color": "#f97316"},
            {"label": "60–75%", "min": 60, "max": 75, "count": 0, "color": "#f59e0b"},
            {"label": "75–90%", "min": 75, "max": 90, "count": 0, "color": "#0ea5e9"},
            {"label": "90–100%", "min": 90, "max": 100.1, "count": 0, "color": "#10b981"},
        ]
        if working_days > 0:
            for pct in pct_values:
                for b in bins:
                    if b["min"] <= pct < b["max"]:
                        b["count"] += 1
                        break

        # 4. Trends (Daily / Monthly / Day-of-Week)
        daily_q = self._apply_filters(
            db.session.query(Attendance.date, func.count(Attendance.id)),
            Attendance, batch, year, department
        ).group_by(Attendance.date).order_by(Attendance.date.desc()).limit(14).all()

        daily_trend = []
        for date_str, presents in reversed(daily_q):
            absent = max(0, total_students - presents)
            rate_pct = round((presents / total_students * 100), 1) if total_students > 0 else 0.0
            daily_trend.append({
                "date": date_str,
                "present": presents,
                "absent": absent,
                "rate_pct": rate_pct,
            })

        # Compute trend direction & delta (latest half vs previous half of observed days)
        trend_direction = "stable"
        trend_delta_pct = 0.0
        if len(daily_trend) >= 2:
            mid = len(daily_trend) // 2
            prev_avg = statistics.mean(d["rate_pct"] for d in daily_trend[:mid])
            curr_avg = statistics.mean(d["rate_pct"] for d in daily_trend[mid:])
            trend_delta_pct = round(curr_avg - prev_avg, 1)
            if trend_delta_pct > 0.5:
                trend_direction = "up"
            elif trend_delta_pct < -0.5:
                trend_direction = "down"

        # Monthly trend (with rate %)
        month_q = self._apply_filters(
            db.session.query(
                func.substr(Attendance.date, 1, 7).label("month"),
                func.count(Attendance.id),
                func.count(func.distinct(Attendance.date)),
            ),
            Attendance, batch, year, department
        ).group_by("month").order_by("month").limit(6).all()

        month_trend = []
        for m_str, m_presents, m_days in month_q:
            m_possible = total_students * (m_days or 1)
            month_trend.append({
                "month": m_str,
                "present": m_presents,
                "days": m_days or 0,
                "rate_pct": round((m_presents / m_possible * 100), 1) if m_possible > 0 else 0.0,
            })

        # Day-of-week pattern across all recorded dates
        daily_all_q = self._apply_filters(
            db.session.query(Attendance.date, func.count(Attendance.id)),
            Attendance, batch, year, department
        ).group_by(Attendance.date).all()

        dow_rates = defaultdict(list)
        dow_presents = defaultdict(list)
        for date_str, presents in daily_all_q:
            try:
                dow = datetime.strptime(date_str, "%Y-%m-%d").weekday()
                dow_presents[dow].append(presents)
                dow_rates[dow].append((presents / total_students * 100) if total_students > 0 else 0.0)
            except Exception:
                continue

        weekday_pattern = []
        for i, day_name in enumerate(WEEKDAY_NAMES):
            rates = dow_rates.get(i, [])
            pres_list = dow_presents.get(i, [])
            weekday_pattern.append({
                "day": day_name,
                "sessions": len(rates),
                "avg_present": round(statistics.mean(pres_list), 1) if pres_list else 0.0,
                "attendance_pct": round(statistics.mean(rates), 1) if rates else 0.0,
            })

        # 5. Automated Insights & Forecasts
        at_risk_total = risk_categories["high"] + risk_categories["critical"]
        at_risk_rate_pct = round((at_risk_total / total_students * 100), 1) if total_students > 0 else 0.0

        insights = []
        if working_days == 0:
            insights.append("No attendance sessions have been recorded yet for this selection.")
        else:
            if risk_categories["critical"] > 0:
                verb = "is" if risk_categories["critical"] == 1 else "are"
                need_verb = "needs" if risk_categories["critical"] == 1 else "need"
                insights.append(
                    f"{_plural(risk_categories['critical'], 'student')} {verb} critically below 60% attendance and {need_verb} immediate follow-up."
                )
            elif at_risk_total == 0:
                insights.append("All students in this selection are meeting the 75% attendance threshold.")

            if len(daily_trend) >= 2:
                delta = daily_trend[-1]["rate_pct"] - daily_trend[-2]["rate_pct"]
                if delta > 0:
                    insights.append(
                        f"Attendance rose by {abs(delta):.1f} pp on the latest recorded day ({daily_trend[-1]['date']})."
                    )
                elif delta < 0:
                    insights.append(
                        f"Attendance dipped by {abs(delta):.1f} pp on the latest recorded day ({daily_trend[-1]['date']})."
                    )
                else:
                    insights.append(
                        f"Attendance held steady at {daily_trend[-1]['rate_pct']:.1f}% on the latest recorded day."
                    )

            if len(class_data) >= 2:
                top_cls, low_cls = class_data[0], class_data[-1]
                spread = round(top_cls["attendance_pct"] - low_cls["attendance_pct"], 1)
                if spread > 0:
                    insights.append(
                        f"{top_cls['label']} leads at {top_cls['attendance_pct']}%, ahead of {low_cls['label']} ({low_cls['attendance_pct']}%) by {spread} pp."
                    )

            if std_dev_pct >= 25:
                insights.append(
                    f"High attendance variance (σ = {std_dev_pct}%) indicates uneven participation across students."
                )
            elif len(pct_values) >= 2:
                insights.append(
                    f"Consistent cohort attendance (σ = {std_dev_pct}%, median {median_pct}%)."
                )

            if all_att_rows:
                late_label = "arrival" if late_count == 1 else "arrivals"
                insights.append(
                    f"Punctuality rate is {punctuality_rate_pct}% ({on_time_count} on-time vs {late_count} late {late_label} after 09:00)."
                )

        predictions = []
        if daily_trend:
            recent_window = daily_trend[-min(5, len(daily_trend)):]
            weighted_forecast = round(statistics.mean(d["rate_pct"] for d in recent_window), 1)
            expected_count = round(total_students * weighted_forecast / 100.0)
            predictions.append(
                f"Projected next-session attendance: {weighted_forecast}% (~{_plural(expected_count, 'student')}) based on the latest {len(recent_window)}-day moving average."
            )
        else:
            predictions.append(f"Expected next-session attendance: {round(overall_attendance_pct)}% based on current baseline.")

        if at_risk_total > 0:
            verb = "is" if at_risk_total == 1 else "are"
            predictions.append(
                f"{_plural(at_risk_total, 'student')} ({at_risk_rate_pct}% of cohort) {verb} below 75% and at risk of detention."
            )
        else:
            predictions.append("Projected detention risk is 0% under the current attendance trend.")

        if working_days > 0 and max_pct == 100.0 and min_pct < 75.0:
            needed_days = sum(1 for s in student_stats if s["pct"] < 75.0)
            predictions.append(
                f"Targeted check-ins for {_plural(needed_days, 'student')} below 75% could lift the cohort mean from {mean_pct}% toward {min(100.0, round(mean_pct + (75.0 - min_pct) / max(1, total_students), 1))}%."
            )

        return {
            "kpis": {
                "total_students": total_students,
                "overall_attendance_pct": overall_attendance_pct,
                "working_days": working_days,
                "total_presents": total_presents,
                "present_today": present_today,
                "absent_today": absent_today,
                "late_today": late_today,
                "at_risk_count": at_risk_total,
                "at_risk_rate_pct": at_risk_rate_pct,
            },
            "statistics": {
                "mean_pct": mean_pct,
                "median_pct": median_pct,
                "std_dev_pct": std_dev_pct,
                "min_pct": min_pct,
                "max_pct": max_pct,
                "q1_pct": q1_pct,
                "q3_pct": q3_pct,
                "punctuality_rate_pct": punctuality_rate_pct,
                "on_time_count": on_time_count,
                "late_count": late_count,
                "avg_confidence_pct": avg_confidence_pct,
                "avg_duration_minutes": avg_duration_minutes,
                "trend_direction": trend_direction,
                "trend_delta_pct": trend_delta_pct,
            },
            "class_data": class_data,
            "department_data": department_data,
            "weekday_pattern": weekday_pattern,
            "risk": {
                "categories": risk_categories,
                "histogram": bins,
                "students": risk_students,
                "all_students": student_stats,
            },
            "leaderboard": {
                "top": leaderboard_top,
                "bottom": leaderboard_bottom,
            },
            "trends": {
                "daily": daily_trend,
                "monthly": month_trend,
            },
            "insights": insights,
            "predictions": predictions,
        }


def get_advanced_analytics_service() -> AdvancedAnalyticsService:
    return AdvancedAnalyticsService()
