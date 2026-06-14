FROM python:3.12-slim

WORKDIR /app

# Install dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy source
COPY . .

# Persist the SQLite database across container restarts via a volume (see docker-compose.yml)
VOLUME ["/app/data"]

EXPOSE 5000

CMD ["python", "app.py"]
