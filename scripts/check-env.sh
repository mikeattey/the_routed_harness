#!/usr/bin/env bash
# Read-only environment check. Changes nothing.
ver() { if command -v "$1" >/dev/null 2>&1; then printf "%-8s %s\n" "$1" "$("$@" 2>&1 | head -1)"; else printf "%-8s NOT FOUND\n" "$1"; fi; }
echo "== tools =="
ver git --version
ver node --version
ver npm --version
ver python3 --version
ver uv --version
ver docker --version
ver brew --version
ver harbor --version
ver pi --version
echo "== machine =="
uname -m
if command -v sysctl >/dev/null 2>&1; then echo "RAM (GiB): $(( $(sysctl -n hw.memsize) / 1073741824 ))"; fi
echo "== docker =="
docker info --format 'CPUs: {{.NCPU}}  Memory (bytes): {{.MemTotal}}' 2>&1 | head -2
echo "== disk free here =="
df -h . | tail -1
echo "== env file =="
[ -f .env ] && echo ".env present (not read)" || echo ".env missing (copy .env.example)"
