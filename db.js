
require("dotenv").config();

const mysql = require("mysql2/promise");

const connection = mysql.createPool({
    host: "localhost",
    user: "root",
    password: process.env.DB_PASSWORD,
    database: "crochet_tracker",
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

module.exports = connection;

// Test the database connection when running this file directly
if (require.main === module) {
    connection.query("SELECT 1")
        .then(() => {
            console.log("Successfully connected to crochet_tracker!");
            return connection.end();
        })
        .catch((err) => {
            console.error("Database connection failed:", err.message);
            process.exitCode = 1;
        });
}
