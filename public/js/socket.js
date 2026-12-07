/**
 * Socket.IO instance creator.
 * Exports a single `socket` for use across all modules.
 * All event handlers are registered in app.js to keep logic centralized.
 *
 * socket.io is loaded as a regular <script> tag in index.html → window.io
 */
export const socket = window.io();
