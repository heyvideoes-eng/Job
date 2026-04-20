# Admin dashboard stub (to be implemented with React/Next.js frontend)

from fastapi import APIRouter

router = APIRouter()

@router.get("/dashboard/jobs")
def get_jobs():
    # TODO: Return jobs and statuses for admin review
    return {"jobs": []}

@router.get("/dashboard/applications")
def get_applications():
    # TODO: Return application history
    return {"applications": []}
