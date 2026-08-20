import { PhoneBot } from "yealink-t21p-client";

const phone = new PhoneBot({
    phone: {
        host: process.env.YEALINK_HOST ?? "192.168.10.2",
        push: {
            username: process.env.YEALINK_PUSH_USER ?? "admin",
            password: process.env.YEALINK_PUSH_PASS ?? "admin",
        },
    },
    eventServer: {
        port: Number(process.env.YEALINK_EVENT_PORT ?? 4567),
        path: "/yealink/events",
    },
    sipPort: Number(process.env.YEALINK_SIP_PORT ?? 5060),
});

phone.on('call', ic => {
    const to = ic.destination.split('sip:')[1].split('@')[0];
    ic.hangUp();
    console.log('Sending to: ' + to);
});
