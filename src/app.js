const path = require('node:path');
const express = require('express');
const apiRouter = require('./routes/api');
const { errorHandler } = require('./errors');

const app = express();
const pub = path.join(__dirname, '..', 'public');
const page = (file) => (req, res) => res.sendFile(path.join(pub, file));

app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.use('/api', apiRouter);

app.use('/css', express.static(path.join(pub, 'css')));
app.use('/js', express.static(path.join(pub, 'js')));

app.get('/', (req, res) => res.redirect('/orders'));
app.get('/login', page('login.html'));
app.get('/orders', page('orders.html'));
app.get('/orders/new', page('create-order.html'));
app.get('/orders/:orderNumber', page('order-details.html'));
app.get('/approvals', page('approvals.html'));
app.use((req, res) => res.status(404).sendFile(path.join(pub, '404.html')));

app.use(errorHandler);

module.exports = app;
