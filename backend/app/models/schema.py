from sqlalchemy import Column, Integer, String, DateTime, Float, Text, ForeignKey, JSON
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import relationship
import datetime

Base = declarative_base()

class Candidate(Base):
    __tablename__ = 'candidates'
    id = Column(Integer, primary_key=True)
    name = Column(String)
    location = Column(String)
    profile_json = Column(JSON)
    resume_path = Column(String)
    portfolio_links = Column(JSON)
    preferences_json = Column(JSON)

class Job(Base):
    __tablename__ = 'jobs'
    id = Column(Integer, primary_key=True)
    source = Column(String)
    external_id = Column(String)
    title = Column(String)
    company = Column(String)
    location = Column(String)
    remote_status = Column(String)
    salary = Column(String)
    date_posted = Column(DateTime)
    apply_url = Column(String)
    description = Column(Text)
    seniority = Column(String)
    employment_type = Column(String)
    industry = Column(String)
    skills = Column(JSON)
    raw_json = Column(JSON)

class JobMatch(Base):
    __tablename__ = 'job_matches'
    id = Column(Integer, primary_key=True)
    candidate_id = Column(Integer, ForeignKey('candidates.id'))
    job_id = Column(Integer, ForeignKey('jobs.id'))
    score = Column(Float)
    match_breakdown_json = Column(JSON)
    status = Column(String)
    reason = Column(String)
    timestamp = Column(DateTime, default=datetime.datetime.utcnow)

class Application(Base):
    __tablename__ = 'applications'
    id = Column(Integer, primary_key=True)
    candidate_id = Column(Integer, ForeignKey('candidates.id'))
    job_id = Column(Integer, ForeignKey('jobs.id'))
    resume_version = Column(String)
    cover_letter = Column(Text)
    screening_answers_json = Column(JSON)
    outreach_note = Column(Text)
    status = Column(String)
    applied_at = Column(DateTime)
    followup_at = Column(DateTime)

class Log(Base):
    __tablename__ = 'logs'
    id = Column(Integer, primary_key=True)
    event_type = Column(String)
    details_json = Column(JSON)
    timestamp = Column(DateTime, default=datetime.datetime.utcnow)
