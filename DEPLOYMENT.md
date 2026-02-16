# Deployment Guide

## Architecture

```
Client (React) → nginx :80
                   ├── static files (HTML/JS/CSS)
                   └── /ws → API :3000 (WebSocket proxy)
                              ├── Whisper :8001 (STT)
                              └── Piper :8002 (TTS)
                              └── Google Vertex AI (LLM, external)
```

## Server Recommendations

### Minimum Spec (for low traffic, 1-5 concurrent users)

| Provider | Instance | vCPU | RAM | Cost |
|----------|----------|------|-----|------|
| **GCP Compute Engine** | `e2-standard-4` | 4 | 16 GB | ~$97/mo |
| **AWS EC2** | `c6i.xlarge` | 4 | 8 GB | ~$122/mo |
| **DigitalOcean** | CPU-Optimized 4vCPU | 4 | 8 GB | ~$84/mo |
| **Hetzner** | CPX31 | 4 | 8 GB | ~$15/mo |

### Recommended Spec (for production, 5-20 concurrent users)

| Provider | Instance | vCPU | RAM | Cost |
|----------|----------|------|-----|------|
| **GCP Compute Engine** | `c2-standard-8` | 8 | 32 GB | ~$245/mo |
| **AWS EC2** | `c6i.2xlarge` | 8 | 16 GB | ~$244/mo |
| **Hetzner** | CPX41 | 8 | 16 GB | ~$28/mo |

### Best Choice

**GCP Compute Engine** is the best fit because:
1. You already use **GCP Vertex AI** for Gemini — lowest latency to the API (same region)
2. No egress charges between Compute Engine and Vertex AI within the same region
3. Use **`europe-west1`** region to match your Vertex AI location

**Budget option: Hetzner** — significantly cheaper, but higher latency to GCP Vertex AI.

### Key Requirements

- **OS**: Ubuntu 22.04+ or Debian 12 (Docker pre-installed images available)
- **CPU**: x86_64 with AVX2 support (for whisper.cpp performance)
- **RAM**: 8 GB minimum (whisper ~300MB, piper ~500MB, torch ~1GB)
- **Disk**: 20 GB SSD minimum (Docker images ~4GB total)
- **Network**: Allow inbound ports 80, 443

## Quick Start

### 1. Install Docker on Server

```bash
# SSH into your server
ssh user@your-server-ip

# Install Docker
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# Log out and back in for group to take effect
```

### 2. Clone and Configure

```bash
git clone git@github.com:ppooii27/pipeline.git
cd pipeline

# Create .env file
cp .env.example .env
nano .env
# Fill in your OPENAI_API_KEY
```

### 3. GCP Vertex AI Authentication

The API uses Google Vertex AI (Gemini). On a GCP Compute Engine VM, authentication is automatic via the VM's service account. Just make sure:

```bash
# Option A: VM service account (recommended for GCP VMs)
# Ensure the VM's service account has "Vertex AI User" role
# No additional config needed — it works automatically

# Option B: Service account key (for non-GCP servers)
# Download a service account key from GCP Console
# Uncomment the volumes/environment lines in docker-compose.yml
```

### 4. Build and Run

```bash
# Build all images (first time takes ~10-15 minutes)
docker compose build

# Start all services
docker compose up -d

# Check logs
docker compose logs -f

# Check individual service
docker compose logs -f api
docker compose logs -f whisper
docker compose logs -f piper
```

### 5. Verify

```bash
# Check all containers are running
docker compose ps

# Test the app
curl http://localhost
```

Your app should be accessible at `http://your-server-ip`.

## Adding HTTPS (SSL)

For production, add SSL using Caddy as a reverse proxy (simplest approach):

```bash
# Install Caddy on the host
sudo apt install -y caddy

# Edit Caddyfile
sudo nano /etc/caddy/Caddyfile
```

```
your-domain.com {
    reverse_proxy localhost:80
}
```

```bash
# Restart Caddy (auto-generates SSL certificate)
sudo systemctl restart caddy
```

Then update `docker-compose.yml` to only expose port 80 on localhost:
```yaml
ports:
  - "127.0.0.1:80:80"
```

## Useful Commands

```bash
# Stop all services
docker compose down

# Rebuild after code changes
docker compose build --no-cache
docker compose up -d

# View resource usage
docker stats

# Restart a single service
docker compose restart api

# Shell into a container for debugging
docker compose exec api sh
docker compose exec whisper bash
```

## Performance Notes

- Docker adds **< 0.1ms** network overhead between containers
- CPU/memory performance is **identical** to bare metal (no virtualization)
- First request after cold start may be slower (model loading) — services warm up automatically
- whisper.cpp uses CPU AVX2/SSE instructions natively inside Docker
- Piper TTS uses CPU-only PyTorch to keep the image small
