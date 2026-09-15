# Dockerfile for the API.  docker-compose builds this automatically.
# (Docker only allows comments on their own line, not at the end of an instruction.)

# Small official Python image.
FROM python:3.12-slim

# Everything below happens in /code inside the container.
WORKDIR /code

# Install dependencies first (separately from the code) so Docker can cache
# this layer — rebuilding after a code change takes seconds, not minutes.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Now copy the application code.
COPY . .

# Security: don't run the server as root inside the container.  If the app is
# ever compromised, the attacker gets an unprivileged user, not root.
RUN useradd --create-home --uid 1000 appuser && chown -R appuser /code
USER appuser

# --reload restarts the server when a file changes; remove it for production.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
