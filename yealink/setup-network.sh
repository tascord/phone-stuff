#!/usr/bin/env bash
set -e

# Yealink Network & Firewall Setup Script
# Automates setting up a static Ethernet connection and firewall rule for Yealink deskphone.

INTERFACE="$1"

if [ -z "$INTERFACE" ]; then
    echo "Error: Network interface argument is missing."
    echo ""
    echo "Usage: $0 <interface-name>"
    echo "Example: $0 enx00e04c697b0e"
    echo ""
    echo "Available network interfaces:"
    ip -br link
    exit 1
fi

# Determine if sudo is needed
SUDO=""
if [ "$EUID" -ne 0 ]; then
    if command -v sudo >/dev/null 2>&1; then
        SUDO="sudo"
    else
        echo "Error: This script requires root privileges. Please run as root or install sudo." >&2
        exit 1
    fi
fi

CON_NAME="Yealink-Static"

echo "=== Configuring NetworkManager Static Connection on '$INTERFACE' ==="

# Check if connection already exists and remove old connection if present
if nmcli -t -f NAME connection show | grep -Fxq "$CON_NAME"; then
    echo "Existing connection '$CON_NAME' found. Removing old connection..."
    $SUDO nmcli connection delete "$CON_NAME"
fi

echo "Creating static ethernet connection '$CON_NAME' on interface '$INTERFACE'..."
$SUDO nmcli connection add type ethernet ifname "$INTERFACE" con-name "$CON_NAME" ipv4.method manual ipv4.addresses 192.168.10.1/24

echo "Activating connection '$CON_NAME'..."
$SUDO nmcli connection up "$CON_NAME"

echo ""
echo "=== Configuring Firewall (Port 4567/tcp) ==="
if command -v ufw >/dev/null 2>&1; then
    echo "Allowing incoming TCP traffic on port 4567 via UFW..."
    $SUDO ufw allow 4567/tcp
else
    echo "Warning: 'ufw' command not found. If using a different firewall, please open port 4567/tcp manually."
fi

echo ""
echo "=== Setup Complete ==="
echo "Your PC interface has been assigned the static IP 192.168.10.1."
echo "Please set your Yealink phone to use Static IPv4 with IP 192.168.10.2 and Gateway 192.168.10.1."
echo "Firewall port 4567/tcp is open for inbound telephony events."
