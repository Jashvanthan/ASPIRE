"""
backend/routes/advanced_analytics_routes.py
-------------------------------------------
REST API endpoints for the Advanced Analytics Dashboard.
"""

from flask import Blueprint, jsonify, request, render_template, Response
import io
import csv

from backend.services.advanced_analytics_service import get_advanced_analytics_service

advanced_analytics_bp = Blueprint("advanced_analytics", __name__)


def _parse_filters():
    batch = request.args.get("batch") or None
    year_str = request.args.get("year")
    year = int(year_str) if year_str and year_str.isdigit() else None
    department = request.args.get("department") or None
    return batch, year, department


@advanced_analytics_bp.route("/advanced-analytics", methods=["GET"])
def advanced_analytics_page():
    """Render the Advanced Analytics Dashboard."""
    return render_template("advanced_analytics.html")


@advanced_analytics_bp.route("/api/advanced-analytics/filters", methods=["GET"])
def get_filters():
    """Returns available batches, years, and departments."""
    svc = get_advanced_analytics_service()
    filters = svc.get_filters()
    return jsonify({"success": True, "data": filters}), 200


@advanced_analytics_bp.route("/api/advanced-analytics/dashboard", methods=["GET"])
def get_dashboard():
    """Retrieve all dashboard KPIs, statistics, charts, insights, and forecasts."""
    batch, year, department = _parse_filters()
    svc = get_advanced_analytics_service()
    data = svc.get_dashboard_data(batch=batch, year=year, department=department)

    if "error" in data:
        return jsonify({"success": False, "message": data["error"]}), 400

    return jsonify({"success": True, "data": data}), 200


@advanced_analytics_bp.route("/api/advanced-analytics/export", methods=["GET"])
def export_csv():
    """Export the current dashboard analytics and student breakdown as CSV."""
    batch, year, department = _parse_filters()
    svc = get_advanced_analytics_service()
    data = svc.get_dashboard_data(batch=batch, year=year, department=department)

    if "error" in data:
        return jsonify({"success": False, "message": data["error"]}), 400

    output = io.StringIO()
    writer = csv.writer(output)

    kpis = data["kpis"]
    stats = data["statistics"]

    writer.writerow(["--- KPI Summary ---"])
    writer.writerow(["Filter Batch", batch or "All"])
    writer.writerow(["Filter Year", year if year is not None else "All"])
    writer.writerow(["Filter Department", department or "All"])
    writer.writerow(["Total Students", kpis["total_students"]])
    writer.writerow(["Overall Attendance %", kpis["overall_attendance_pct"]])
    writer.writerow(["Working Days", kpis["working_days"]])
    writer.writerow(["Present Today", kpis["present_today"]])
    writer.writerow(["Absent Today", kpis["absent_today"]])
    writer.writerow(["Late Today", kpis["late_today"]])
    writer.writerow(["At-Risk Students (<75%)", kpis["at_risk_count"]])
    writer.writerow([])

    writer.writerow(["--- Statistical Summary ---"])
    writer.writerow(["Mean Attendance %", stats["mean_pct"]])
    writer.writerow(["Median Attendance %", stats["median_pct"]])
    writer.writerow(["Std Deviation %", stats["std_dev_pct"]])
    writer.writerow(["Min %", stats["min_pct"]])
    writer.writerow(["Max %", stats["max_pct"]])
    writer.writerow(["Q1 (25th pct) %", stats["q1_pct"]])
    writer.writerow(["Q3 (75th pct) %", stats["q3_pct"]])
    writer.writerow(["Punctuality Rate %", stats["punctuality_rate_pct"]])
    writer.writerow(["Avg Confidence %", stats["avg_confidence_pct"] if stats["avg_confidence_pct"] is not None else "N/A"])
    writer.writerow(["Avg Duration (min)", stats["avg_duration_minutes"] if stats["avg_duration_minutes"] is not None else "N/A"])
    writer.writerow([])

    writer.writerow(["--- Class-wise Breakdown ---"])
    writer.writerow(["Class", "Students", "Present Today", "Attendance %"])
    for c in data["class_data"]:
        writer.writerow([c["label"], c["total"], c["present_today"], c["attendance_pct"]])
    writer.writerow([])

    writer.writerow(["--- Student Attendance & Risk ---"])
    writer.writerow(["Name", "Student ID", "Department", "Class", "Present Days", "Absent Days", "Attendance %", "Risk Level"])
    for s in data["risk"]["all_students"]:
        writer.writerow([
            s["name"], s["id"], s["department"], s["class_label"],
            s["presents"], s["absents"], s["pct"], s["risk"].upper()
        ])

    return Response(
        output.getvalue(),
        mimetype="text/csv",
        headers={"Content-disposition": "attachment; filename=advanced_analytics_export.csv"}
    )
