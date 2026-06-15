const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');
const express = require('express');

const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3000;

// Servidor Express para mantener vivo el bot y recibir alertas de Cron-Job
app.get('/ping', (req, res) => {
    res.send('Bot de Bosses operativo 24/7');
});

// Base de datos simulada en memoria para los Bosses (puedes ajustar los tiempos base)
const bosses = {
    'nix': { nombre: 'Nix', intervaloHoras: 4, ultimaAparicion: Date.now() - (3 * 60 * 60 * 1000) }, // Ejemplo: Nació hace 3 horas
    'lord of ferea': { nombre: 'Lord of Ferea', intervaloHoras: 6, ultimaAparicion: Date.now() }
};

// Función para calcular el tiempo restante
function calcularTiempo(bossKey) {
    const boss = bosses[bossKey];
    if (!boss) return "Boss no registrado.";
    
    const ahora = Date.now();
    const proximaAparicion = boss.ultimaAparicion + (boss.intervaloHoras * 60 * 60 * 1000);
    const tiempoRestanteMs = proximaAparicion - ahora;

    if (tiempoRestanteMs <= 0) {
        return `⚠️ *${boss.nombre}*: ¡Ya nació! Debería estar vivo en el mapa.`;
    }

    const totalMinutos = Math.floor(tiempoRestanteMs / (1000 * 60));
    const horas = Math.floor(totalMinutos / 60);
    const minutos = totalMinutos % 60;

    return `⏰ *${boss.nombre}*: Faltan *${horas}h ${minutos}m* para su aparición.`;
}

async function connectToWhatsApp() {
    // Guarda la sesión en una carpeta local en Render de forma temporal
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    
    const sock = makeWASocket({
        logger: pino({ level: 'silent' }),
        auth: state,
        printQRInTerminal: false // No imprimimos QR porque usaremos Pairing Code
    });

    // --- MÉTODO DE VINCULACIÓN POR CÓDIGO DE TEXTO ---
    if (!sock.authState.creds.registered) {
        // Pon aquí tu número de teléfono con el código de país (Ej: 54911XXXXXXXX o 58412XXXXXXX)
        // Puedes cambiarlo por una variable de entorno en Render para mayor seguridad
        const numeroTelefono = process.env.NUMERO_TELEFONO; 
        
        if (numeroTelefono) {
            setTimeout(async () => {
                try {
                    let code = await sock.requestPairingCode(numeroTelefono);
                    console.log(`\n==========================================`);
                    console.log(`TU CÓDIGO DE VINCULACIÓN ES: ${code}`);
                    console.log(`==========================================\n`);
                } catch (err) {
                    console.error("Error al generar el código de vinculación:", err);
                }
            }, 3000);
        } else {
            console.log("Por favor, configura la variable de entorno NUMERO_TELEFONO en Render para vincular.");
        }
    }

    // Guardar credenciales cada vez que se actualicen
    sock.ev.on('creds.update', saveCreds);

    // Monitorear el estado de la conexión
    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'close') {
            const shouldReconnect = lastDisconnect.error?.output?.statusCode !== DisconnectReason.loggedOut;
            console.log('Conexión cerrada debido a ', lastDisconnect.error, ', reconectando: ', shouldReconnect);
            if (shouldReconnect) {
                connectToWhatsApp();
            }
        } else if (connection === 'open') {
            console.log('¡Conexión exitosa con WhatsApp!');
        }
    });

    // Escuchar mensajes del grupo
    sock.ev.on('messages.upsert', async m => {
        const msg = m.messages[0];
        if (!msg.message || msg.key.fromMe) return;

        const from = msg.key.remoteJid; // ID del grupo o chat
        const text = msg.message.conversation || msg.message.extendedTextMessage?.text || '';
        
        const comando = text.toLowerCase().trim();

        // Comando !Boss Nix
        if (comando === '!boss nix') {
            const respuesta = calcularTiempo('nix');
            await sock.sendMessage(from, { text: respuesta });
        }
        
        // Comando !Boss Lord Of Ferea
        if (comando === '!boss lord of ferea') {
            const respuesta = calcularTiempo('lord of ferea');
            await sock.sendMessage(from, { text: respuesta });
        }

        // Comando general !Boss all
        if (comando === '!boss all') {
            let respuestaGlobal = "📋 *ESTADO GLOBAL DE BOSSES* 📋\n\n";
            respuestaGlobal += calcularTiempo('nix') + "\n";
            respuestaGlobal += calcularTiempo('lord of ferea');
            await sock.sendMessage(from, { text: respuestaGlobal });
        }
    });

    // Ruta externa para que Cron-Job envíe alertas automáticas al grupo
    app.post('/alerta-cron', async (req, res) => {
        const { grupoId, mensaje } = req.body;
        if (grupoId && mensaje) {
            try {
                await sock.sendMessage(grupoId, { text: mensaje });
                res.status(200).send('Alerta enviada correctamente');
            } catch (error) {
                res.status(500).send('Error al enviar mensaje de alerta');
            }
        } else {
            res.status(400).send('Faltan parámetros');
        }
    });
}

// Iniciar servidor express y bot
app.listen(PORT, () => {
    console.log(`Servidor Express corriendo en el puerto ${PORT}`);
    connectToWhatsApp();
});
                        
