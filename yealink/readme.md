# Yealink T21P E2 Setup & Troubleshooting Guide

This guide walks through physically connecting, configuring network connectivity, setting up phone-side options via the Web UI, and testing the `yealink-t21p-client` TypeScript library with a **Yealink T21P E2** deskphone connected directly to a Linux PC via an Ethernet adapter.

---

## Architecture Overview

1. **Outbound (PC → Phone):** The tool sends HTTP POST requests to `http://<PHONE_IP>/` with XML payloads to display messages or trigger dial prompts via the Yealink Push XML Browser API / Action URI.
2. **Inbound (Phone → PC):** The phone sends HTTP GET notifications to `http://<PC_IP>:4567/yealink/events` when lines go off-hook, ring, or change state via Yealink Action URLs.

---

## Step 1: Physical & Power Connection

1. **Ethernet Port:** Plug your Ethernet adapter into the **Internet** (or **LAN**) port on the back of the T21P E2 (do **not** use the daisy-chain *PC* port).
2. **Power Supply:** Since standard USB-to-Ethernet dongles do not supply Power-over-Ethernet (PoE), plug in the phone's **5V DC power adapter**.

---

## Step 2: Establish the Network Link (Linux)

Because the phone is directly attached to your PC's Ethernet interface without a router or switch, you must provide IP connectivity.

### Option A: Static IP Configuration (Recommended)

1. **On your Linux PC:**
   Run the helper script (or set up via `nmcli`):
   ```bash
   ./setup-network.sh <interface-name>
   # e.g., ./setup-network.sh enx00e04c697b0e
   ```
   *(This assigns your PC interface the static IP `192.168.10.1/24` and opens firewall port 4567).*

2. **On the Phone Keypad (if Web UI is not accessible yet):**
   - Press **Menu** → **Settings** → **Advanced** (Default password: `admin`).
   - Select **Network** → **WAN Port** → **IPv4** → Set **Type** to `Static IP`.
   - Set:
     - **IP Address:** `192.168.10.2`
     - **Subnet Mask:** `255.255.255.0`
     - **Gateway:** `192.168.10.1`
   - Save changes (the phone will reboot or reinitialize network).

---

### Option B: NetworkManager "Shared" Mode (DHCP Gateway)

If you prefer your PC to act as a DHCP server and auto-assign an IP:

```bash
nmcli connection add type ethernet ifname <interface-name> con-name "Yealink-Direct" ipv4.method shared
nmcli connection up "Yealink-Direct"
```
*Note: Your PC interface will take IP `10.42.0.1`, and the phone will receive a `10.42.0.x` lease.*

---

### Verifying Network Connectivity

1. **Check the Phone's IP Address:**
   - On the phone keypad: Press **Menu** → **Status** (or press the **OK** button in idle screen).
2. **Ping the Phone from PC:**
   ```bash
   ping -c 3 <PHONE_IP>
   ```
3. **Allow Port 4567 in Linux Firewall:**
   ```bash
   sudo ufw allow 4567/tcp
   ```

---

## Step 3: Yealink Web UI Configuration

1. Open your web browser on your PC and navigate to `http://<PHONE_IP>` (e.g., `http://192.168.10.2`).
2. Log in as **admin** (Default Username: `admin`, Password: `admin`).

### A. Configure a Local Line Appearance (Required for Off-hook events)
By default, an unconfigured phone line will not fire off-hook events. We must create a dummy local line appearance.

1. Navigate to **Account** → **Register** (or **Line 1**).
2. Set:
   * **Line Active:** `Enabled`
   * **Label:** `101`
   * **Display Name:** `Station 1`
   * **Register Name:** `101`
   * **User Name:** `101`
   * **Password:** `101`
3. Under **SIP Server 1**:
   * **Server Host:** `<YOUR_PC_IP>` (e.g. `192.168.10.1`)
   * **Port:** `5060`
4. Click **Confirm** at the bottom of the page.

---

### B. Configure Action URI (Outbound Commands / Remote Control)

1. Navigate to **Features** → **Remote Control**.
2. Under **Action URI allow IP List**, enter `any` (or your PC's IP, e.g. `192.168.10.1`).
3. Click **Confirm**.

---

### C. Configure Action URLs (Inbound Telephony Events)

1. Navigate to **Features** → **Action URL**.
2. Fill in the event URLs using your PC's IP address (replace `<YOUR_PC_IP>` with `192.168.10.1` or `10.42.0.1`):

   * **Off Hook:** `http://<YOUR_PC_IP>:4567/yealink/events?event=offhook&ip=$ip&mac=$mac`
   * **On Hook:** `http://<YOUR_PC_IP>:4567/yealink/events?event=onhook&ip=$ip&mac=$mac`
   * **Incoming Call:** `http://<YOUR_PC_IP>:4567/yealink/events?event=incoming&ip=$ip&mac=$mac`
   * **Outgoing Call:** `http://<YOUR_PC_IP>:4567/yealink/events?event=outgoing&ip=$ip&mac=$mac`
   * **Established:** `http://<YOUR_PC_IP>:4567/yealink/events?event=established&ip=$ip&mac=$mac`
   * **Terminated:** `http://<YOUR_PC_IP>:4567/yealink/events?event=terminated&ip=$ip&mac=$mac`

3. Click **Confirm** at the bottom of the page to save.

---

## Step 4: Running and Testing the Client

### 1. Install & Build
```bash
npm install
npm run build
```

### 2. Run the Client Server
Launch the application server using environment variables matching your setup:

```bash
YEALINK_HOST="192.168.10.2" \
YEALINK_PUSH_USER="admin" \
YEALINK_PUSH_PASS="admin" \
YEALINK_EVENT_PORT=4567 \
npm run provision
```

### 3. Verification Steps
- **Inbound Events:** Lift the handset or press the line key. The terminal will log call state transitions (e.g., `Dialtone`, `Offhook`).
- **Push Messages:** In `examples/basic-usage.ts`, uncomment:
  ```ts
  await client.pushMessage("Hello from Yealink client!", "Normal");
  ```
  Run `npm run provision` and verify the notification screen displays on the phone.
- **Dial Prompts:** Use `await client.promptDial("1234");` to trigger a click-to-dial confirmation prompt on the phone screen.
