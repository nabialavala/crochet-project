require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs/promises");
const multer = require("multer");
const bcrypt = require("bcrypt");
const { randomUUID } = require("crypto");
const session = require("express-session");
const db = require("./db");
const crochetProjects = require("./data/projects.json");
const { recommend, searchProjects } = require("./services/recommender");

const app = express();
const PORT = 3000;

// Configure EJS
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// Read registration and login form submissions
app.use(express.urlencoded({ extended: false }));

// Load CSS, JavaScript, and images
app.use(express.static(path.join(__dirname, "public")));

// Configure login sessions
app.use(session({
    name: "crochet.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: false
    }
}));

// Make logged-in user available to existing EJS pages
app.use((req, res, next) => {
    res.locals.user = req.session.user || null;
    next();
});

// Display homepage
app.get("/", async (req, res) => {
    const loginSuccess = req.session.loginSuccess === true;

    if (loginSuccess) {
        delete req.session.loginSuccess;
    }

    const [rows] = await db.execute(`
        SELECT * FROM projects
        ORDER BY CASE WHEN image IS NULL OR image = '' OR image IN ('/images/coming-soon.jpg', '/images/Placeholder.png') THEN 1 ELSE 0 END,
                 project_id DESC
        LIMIT 4
    `);
    res.render("index", { loginSuccess, featuredProjects: rows.map(formatProject) });
});

// Display Discover page with AI recommendations
app.get("/discover", async (req, res) => {
    const preferences = {
        category: String(req.query.category || "all"),
        skill: String(req.query.skill || ""),
        budget: String(req.query.budget || ""),
        time: String(req.query.time || ""),
        tags: String(req.query.tags || "")
    };

    const search = String(req.query.search || "");
    const useAI = req.query.recommend === "1";

    const [rows] = await db.execute("SELECT * FROM projects ORDER BY project_id");
    let projects = rows.map(formatProject);

    projects = searchProjects(search, projects);

    let error = null;

    if (useAI) {
        try {
            projects = recommend(
                preferences,
                "constraint-aware",
                projects
            );
        } catch (err) {
            error = err.message;
        }
    }

    res.render("discover", {
        projects,
        preferences,
        search,
        useAI,
        error
    });
});

// Display About page
app.get("/about", (req, res) => {
    res.render("about");
});

// Temporary placeholder pages
const placeholderPages = [
    { path: "/contact", title: "Contact" },
];

placeholderPages.forEach((page) => {
    app.get(page.path, (req, res) => {
        res.render("placeholder", { title: page.title });
    });
});

// Display profile
app.get("/profile", (req, res) => {
    if (!req.session.user) {
        return res.redirect("/login.html");
    }

    res.render("profile");
});

// Display registration page
app.get(["/register.html", "/register", "/signup"], (req, res) => {
    res.render("register", {
        error: null,
        formData: {}
    });
});

// Process registration form
app.post("/register", async (req, res) => {
    const username = String(req.body.username || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const confirmPassword = String(req.body.confirmPassword || "");

    const formData = { username, email };

    if (!username || !email || !password || !confirmPassword) {
        return res.status(400).render("register", {
            error: "Please complete all fields.",
            formData
        });
    }

    if (
        username.length > 50 ||
        email.length > 255 ||
        password.length < 8 ||
        password.length > 72
    ) {
        return res.status(400).render("register", {
            error: "Please enter a valid username, email, and password between 8 and 72 characters.",
            formData
        });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).render("register", {
            error: "Please enter a valid email address.",
            formData
        });
    }

    if (password !== confirmPassword) {
        return res.status(400).render("register", {
            error: "Passwords do not match.",
            formData
        });
    }

    try {
        const [existingUsers] = await db.execute(
            "SELECT user_id FROM users WHERE username = ? OR email = ? LIMIT 1",
            [username, email]
        );

        if (existingUsers.length > 0) {
            return res.status(409).render("register", {
                error: "That username or email is already registered.",
                formData
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);

        await db.execute(
            "INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)",
            [username, email, passwordHash]
        );

        return res.status(201).render("auth-result", {
            title: "Registration Successful",
            message: "you have successfully registered",
            linkText: "Go to Login",
            linkHref: "/login.html"
        });

    } catch (err) {
        if (err.code === "ER_DUP_ENTRY") {
            return res.status(409).render("register", {
                error: "That username or email is already registered.",
                formData
            });
        }

        console.error("Registration error:", err);

        return res.status(500).render("register", {
            error: "Registration could not be completed. Please try again.",
            formData
        });
    }
});

// Display login page
app.get(["/login.html", "/login"], (req, res) => {
    res.render("login", {
        error: null,
        username: ""
    });
});

// Process login form
app.post("/login", async (req, res) => {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");

    if (!username || !password) {
        return res.status(401).render("login", {
            error: "the login credentials were in correct",
            username
        });
    }

    try {
        const [users] = await db.execute(
            "SELECT user_id, username, password_hash FROM users WHERE username = ? LIMIT 1",
            [username]
        );

        if (users.length === 0) {
            return res.status(401).render("login", {
                error: "the login credentials were in correct",
                username
            });
        }

        const user = users[0];

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).render("login", {
                error: "the login credentials were in correct",
                username
            });
        }

        req.session.regenerate((err) => {
            if (err) {
                console.error("Session error:", err);
                return res.status(500).send("Unable to log in.");
            }

            req.session.user = {
                userId: user.user_id,
                username: user.username
            };

            // Show the required success message once on Home
            req.session.loginSuccess = true;

            req.session.save((err) => {
                if (err) {
                    console.error("Session save error:", err);
                    return res.status(500).send("Unable to log in.");
                }

                return res.redirect("/");
            });
        });

    } catch (err) {
        console.error("Login error:", err);
        return res.status(500).send("Unable to log in.");
    }
});

// Log out
app.all("/logout", (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error("Logout error:", err);
            return res.status(500).send("Unable to log out.");
        }

        res.clearCookie("crochet.sid");
        res.redirect("/login.html");
    });
});

// Original crochet projects with detailed instructions
const sampleProjects = {
    "strawberry-plushie": {
        title: "Strawberry Plushie",
        image: "/images/Placeholder.png",
        description: "Create an adorable strawberry plushie using basic crochet stitches. Perfect for beginners learning amigurumi.",
        difficulty: "Beginner",
        materials: [
            "Stuffing",
            "Yarn needle",
            "Stitch marker",
            "Scissors"
        ],
        yarn: "Medium-weight cotton yarn in red and green",
        hook: "3.5 mm",
        instructions: [
            "Crochet the strawberry body using rounds of single crochet.",
            "Gradually increase and decrease stitches to form the strawberry shape.",
            "Add stuffing before closing the body.",
            "Crochet green leaves and attach them to the top.",
            "Weave in the remaining yarn ends."
        ]
    },

    "sunflower-tote-bag": {
        title: "Sunflower Tote Bag",
        image: "/images/Placeholder.png",
        description: "Make a reusable tote bag featuring colorful sunflower granny squares. A practical accessory for everyday use.",
        difficulty: "Intermediate",
        materials: [
            "Yarn needle",
            "Stitch markers",
            "Scissors"
        ],
        yarn: "Medium-weight cotton yarn in brown, yellow, and a background color",
        hook: "4.0 mm",
        instructions: [
            "Crochet the centers of the sunflower granny squares.",
            "Add yellow petals around each center.",
            "Complete the outer rounds of each square.",
            "Join the squares to create the front and back panels.",
            "Join the panels and crochet handles.",
            "Weave in loose ends."
        ]
    },

    "crochet-bucket-hat": {
        title: "Crochet Bucket Hat",
        image: "/images/Placeholder.png",
        description: "Crochet a stylish bucket hat using simple stitches. Customize it with your favorite yarn colors.",
        difficulty: "Beginner",
        materials: [
            "Stitch marker",
            "Yarn needle",
            "Scissors"
        ],
        yarn: "Medium-weight cotton yarn",
        hook: "5.0 mm",
        instructions: [
            "Begin with a circular crown.",
            "Increase stitches until the crown reaches the desired size.",
            "Crochet even rounds to form the sides.",
            "Increase stitches to create the brim.",
            "Finish the edge and weave in loose ends."
        ]
    },

    "daisy-granny-square-blanket": {
        title: "Daisy Granny Square Blanket",
        image: "/images/Placeholder.png",
        description: "Create a cozy blanket by joining individual daisy granny squares. A relaxing project that builds your crochet skills.",
        difficulty: "Expert",
        materials: [
            "Yarn needle",
            "Scissors",
            "Stitch markers"
        ],
        yarn: "Medium-weight yarn in your preferred colors",
        hook: "5.0 mm",
        instructions: [
            "Crochet the center of each daisy.",
            "Create petals around the center.",
            "Work the outer rounds to form granny squares.",
            "Repeat until you have enough squares for your blanket.",
            "Join the squares together.",
            "Add a border and weave in loose ends."
        ]
    }
};

// Convert database rows to the existing Discover and details format.
function formatProject(row) {
    const lines = value => String(value || "").split(/\r?\n/).filter(Boolean);
    return {
        ...row,
        id: row.project_id,
        materials: lines(row.materials),
        instructions: lines(row.instructions),
        tags: String(row.tags || "").split(",").map(tag => tag.trim()).filter(Boolean),
        estimatedCost: Number(row.estimated_cost),
        estimatedHours: Number(row.estimated_hours),
        image: (!row.image || row.image === "/images/coming-soon.jpg") ? "/images/Placeholder.png" : row.image
    };
}

// Import the original sample catalog without overwriting existing records.
async function seedProjects() {
    for (const original of crochetProjects) {
        const project = { ...sampleProjects[original.slug], ...original };
        await db.execute(
            `INSERT INTO projects
            (slug, title, description, category, difficulty, materials, yarn, hook,
             instructions, image, estimated_cost, estimated_hours, tags)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE slug = slug`,
            [project.slug, project.title, project.description || `${project.category} crochet project.`,
             project.category, project.difficulty, (project.materials || []).join("\n"),
             project.yarn || "", project.hook || "", (project.instructions || []).join("\n"),
             project.image || "/images/Placeholder.png", project.estimatedCost,
             project.estimatedHours, project.tags.join(", ")]
        );
    }
}

function requireLogin(req, res, next) {
    if (!req.session.user?.userId) return res.redirect("/login.html");
    next();
}

const categories = ["Amigurumi", "Accessories", "Clothing", "Home Decor", "Bags", "Blankets"];
const difficulties = ["Beginner", "Intermediate", "Expert"];

function readProjectForm(body) {
    const data = {};
    for (const key of ["title", "description", "category", "difficulty", "materials", "yarn", "hook", "instructions", "tags", "estimated_cost", "estimated_hours"]) {
        data[key] = String(body[key] ?? "").trim();
    }
    return data;
}

function validProject(p) {
    return p.title && p.title.length <= 255 && p.description && p.materials && p.instructions &&
        categories.includes(p.category) && difficulties.includes(p.difficulty) &&
        p.yarn.length <= 255 && p.hook.length <= 100 &&
        [p.description, p.materials, p.instructions, p.tags].every(v => Buffer.byteLength(v) <= 65000) &&
        [p.estimated_cost, p.estimated_hours].every(v => v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 99999999.99);
}

function projectValues(p) {
    return [p.title, p.description, p.category, p.difficulty, p.materials,
        p.yarn, p.hook, p.instructions, Number(p.estimated_cost), Number(p.estimated_hours), p.tags];
}

function renderProjectForm(res, project, editing, error = null) {
    return res.status(error ? 400 : 200).render("project-form", { project, editing, error, categories, difficulties });
}

// Validate optional project photo uploads before writing them to disk.
const uploadPhoto = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 20, fieldSize: 65536 }
}).single("photo");

function photoExtension(file) {
    if (!file) return null;
    const b = file.buffer;
    if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) return ".jpg";
    if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ".png";
    if (["GIF87a", "GIF89a"].includes(b.toString("ascii", 0, 6))) return ".gif";
    if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return ".webp";
    return null;
}

function readPhoto(req, res, next) {
    uploadPhoto(req, res, err => {
        if (err || (req.file && !photoExtension(req.file))) {
            const project = { ...readProjectForm(req.body || {}), ...(req.project ? { slug: req.project.slug, image: req.project.image } : {}) };
            return renderProjectForm(res, project, Boolean(req.project), "Choose a JPEG, PNG, WebP or GIF photo no larger than 5 MB.");
        }
        next();
    });
}

async function storePhoto(file, fallback = "/images/Placeholder.png") {
    if (!file) return fallback;
    const name = randomUUID() + photoExtension(file);
    const folder = path.join(__dirname, "public", "uploads");
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, name), file.buffer, { flag: "wx" });
    return `/uploads/${name}`;
}

// Create a project (logged-in users only).
app.get("/projects/new", requireLogin, (req, res) => {
    renderProjectForm(res, { estimated_cost: 0, estimated_hours: 0 }, false);
});

app.post("/projects/new", requireLogin, readPhoto, async (req, res) => {
    const project = readProjectForm(req.body);
    if (!validProject(project)) return renderProjectForm(res, project, false, "Please complete all required fields with valid values.");
    const slug = randomUUID();
    const image = await storePhoto(req.file);
    await db.execute(
        `INSERT INTO projects (user_id, slug, title, description, category, difficulty,
         materials, yarn, hook, instructions, estimated_cost, estimated_hours, tags, image)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.session.user.userId, slug, ...projectValues(project), image]
    );
    res.redirect(`/projects/${slug}`);
});

async function requireOwner(req, res, next) {
    const [rows] = await db.execute("SELECT * FROM projects WHERE slug = ?", [req.params.slug]);
    if (!rows.length) return res.status(404).send("Project not found.");
    if (rows[0].user_id !== req.session.user.userId) return res.status(403).send("You can only modify your own projects.");
    req.project = rows[0];
    next();
}

app.get("/projects/:slug/edit", requireLogin, requireOwner, (req, res) => {
    renderProjectForm(res, req.project, true);
});

app.post("/projects/:slug/edit", requireLogin, requireOwner, readPhoto, async (req, res) => {
    const project = { ...readProjectForm(req.body), slug: req.params.slug, image: req.project.image };
    if (!validProject(project)) return renderProjectForm(res, project, true, "Please complete all required fields with valid values.");
    const image = await storePhoto(req.file, (!req.project.image || req.project.image === "/images/coming-soon.jpg") ? "/images/Placeholder.png" : req.project.image);
    await db.execute(
        `UPDATE projects SET title = ?, description = ?, category = ?, difficulty = ?,
         materials = ?, yarn = ?, hook = ?, instructions = ?, estimated_cost = ?,
         estimated_hours = ?, tags = ?, image = ? WHERE slug = ? AND user_id = ?`,
        [...projectValues(project), image, project.slug, req.session.user.userId]
    );
    res.redirect(`/projects/${project.slug}`);
});

app.post("/projects/:slug/delete", requireLogin, requireOwner, async (req, res) => {
    await db.execute("DELETE FROM projects WHERE slug = ? AND user_id = ?", [req.params.slug, req.session.user.userId]);
    res.redirect("/discover");
});

// Personal project lists: every query is scoped to the logged-in user.
app.get("/saved", requireLogin, async (req, res) => {
    const [rows] = await db.execute(`SELECT p.*, t.status AS tracker_status
        FROM saved_projects s JOIN projects p ON p.project_id = s.project_id
        LEFT JOIN tracked_projects t ON t.project_id = p.project_id AND t.user_id = s.user_id
        WHERE s.user_id = ? ORDER BY p.title`, [req.session.user.userId]);
    res.render("personal-projects", { projects: rows.map(formatProject), tracking: false });
});

app.get("/tracker", requireLogin, async (req, res) => {
    const [rows] = await db.execute(`SELECT p.*, t.status AS tracker_status
        FROM tracked_projects t JOIN projects p ON p.project_id = t.project_id
        WHERE t.user_id = ? ORDER BY p.title`, [req.session.user.userId]);
    res.render("personal-projects", { projects: rows.map(formatProject), tracking: true });
});

async function requireProject(req, res, next) {
    const [rows] = await db.execute("SELECT project_id FROM projects WHERE slug = ?", [req.params.slug]);
    if (!rows.length) return res.status(404).send("Project not found.");
    req.projectId = rows[0].project_id;
    next();
}

app.post("/projects/:slug/save", requireLogin, requireProject, async (req, res) => {
    await db.execute(`INSERT INTO saved_projects (user_id, project_id) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE project_id = saved_projects.project_id`, [req.session.user.userId, req.projectId]);
    res.redirect(`/projects/${req.params.slug}`);
});

app.post("/projects/:slug/unsave", requireLogin, requireProject, async (req, res) => {
    await db.execute("DELETE FROM saved_projects WHERE user_id = ? AND project_id = ?", [req.session.user.userId, req.projectId]);
    res.redirect(req.body.from === "saved" ? "/saved" : `/projects/${req.params.slug}`);
});

app.post("/projects/:slug/track", requireLogin, requireProject, async (req, res) => {
    await db.execute(`INSERT INTO tracked_projects (user_id, project_id) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE project_id = tracked_projects.project_id`, [req.session.user.userId, req.projectId]);
    res.redirect("/tracker");
});

app.post("/projects/:slug/status", requireLogin, requireProject, async (req, res) => {
    const status = req.body.status;
    if (!["Not Started", "In Progress", "Completed"].includes(status)) return res.status(400).send("Invalid project status.");
    await db.execute("UPDATE tracked_projects SET status = ? WHERE user_id = ? AND project_id = ?", [status, req.session.user.userId, req.projectId]);
    res.redirect("/tracker");
});

app.post("/projects/:slug/untrack", requireLogin, requireProject, async (req, res) => {
    await db.execute("DELETE FROM tracked_projects WHERE user_id = ? AND project_id = ?", [req.session.user.userId, req.projectId]);
    res.redirect("/tracker");
});

// Display individual crochet project details from the database.
app.get("/projects/:slug", async (req, res) => {
    const [rows] = await db.execute("SELECT * FROM projects WHERE slug = ?", [req.params.slug]);
    const isLoggedIn = Boolean(req.session.user?.userId);
    const project = rows.length ? formatProject(rows[0]) : null;
    let isSaved = false;
    let isTracked = false;
    if (project && isLoggedIn) {
        const params = [req.session.user.userId, project.project_id];
        const [saved] = await db.execute("SELECT 1 FROM saved_projects WHERE user_id = ? AND project_id = ?", params);
        const [tracked] = await db.execute("SELECT 1 FROM tracked_projects WHERE user_id = ? AND project_id = ?", params);
        isSaved = saved.length > 0;
        isTracked = tracked.length > 0;
    }
    res.status(project ? 200 : 404).render("project-details", { project, isLoggedIn, isSaved, isTracked });
});

// Handle unexpected server errors.
app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return next(err);
    res.status(500).send("Something went wrong. Please try again.");
});

// Start server after the sample catalog is available in the database.
seedProjects().then(() => {
    app.listen(PORT, () => {
        console.log(`Server running at http://localhost:${PORT}`);
    });
}).catch(err => {
    console.error("Unable to initialize projects:", err.message);
    process.exit(1);
});
