import { existsSync } from 'node:fs'

// Lokale Entwicklung: Variablen aus .env laden, falls vorhanden. In Docker kommen sie aus der Umgebung.
if (existsSync('.env')) process.loadEnvFile('.env')
