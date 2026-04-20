from apscheduler.schedulers.background import BackgroundScheduler
from datetime import datetime, timedelta
from app.aggregator.fetch_jobs import fetch_recent_jobs
from app.matching.scoring import score_and_filter_jobs
from app.notifications.report import send_daily_report
from app.models.schema import Candidate

# This function will be scheduled to run daily

def daily_job_discovery():
    print(f"[Scheduler] Running daily job discovery at {datetime.now()}")
    # 1. Fetch jobs posted/updated in last 24h
    jobs = fetch_recent_jobs(since=datetime.now() - timedelta(days=1))
    # 2. Score and filter jobs
    shortlisted, rejected, review, skipped, log = score_and_filter_jobs(jobs, Candidate)
    # 3. Send daily report
    send_daily_report(shortlisted, rejected, review, skipped, log)

scheduler = BackgroundScheduler()
scheduler.add_job(daily_job_discovery, 'cron', hour=6, minute=30)  # 12:00 PM IST = 6:30 AM UTC

if __name__ == "__main__":
    scheduler.start()
    print("[Scheduler] Started. Press Ctrl+C to exit.")
    try:
        while True:
            pass
    except (KeyboardInterrupt, SystemExit):
        scheduler.shutdown()
