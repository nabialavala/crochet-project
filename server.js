require("dotenv").config();

const express = require("express");
const path = require("path");
const bcrypt = require("bcrypt");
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
app.get("/", (req, res) => {
    const loginSuccess = req.session.loginSuccess === true;

    if (loginSuccess) {
        delete req.session.loginSuccess;
    }

    res.render("index", { loginSuccess });
});

// Display Discover page with AI recommendations
app.get("/discover", (req, res) => {
    const preferences = {
        category: String(req.query.category || "all"),
        skill: String(req.query.skill || ""),
        budget: String(req.query.budget || ""),
        time: String(req.query.time || ""),
        tags: String(req.query.tags || "")
    };

    const search = String(req.query.search || "");
    const useAI = req.query.recommend === "1";

    let projects = crochetProjects.map(project => ({
        image: "/images/coming-soon.jpg",
        description: `${project.category} crochet project.`,
        ...sampleProjects[project.slug],
        ...project
    }));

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
    { path: "/tracker", title: "My Tracker" },
    { path: "/saved", title: "Saved Projects" },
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
        image: "/images/coming-soon.jpg",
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
        image: "/images/coming-soon.jpg",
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
        image: "/images/coming-soon.jpg",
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
        image: "/images/coming-soon.jpg",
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

// Display individual crochet project details
app.get("/projects/:slug", (req, res) => {
    const catalogProject = crochetProjects.find(
        project => project.slug === req.params.slug
    );

    const isLoggedIn = Boolean(req.session.user?.userId);

    if (!catalogProject) {
        return res.status(404).render("project-details", {
            project: null,
            isLoggedIn
        });
    }

    const project = {
        image: "/images/coming-soon.jpg",
        description: `${catalogProject.category} crochet project.`,
        materials: [],
        instructions: [],
        yarn: "Coming soon",
        hook: "Coming soon",
        ...sampleProjects[catalogProject.slug],
        ...catalogProject
    };

    res.render("project-details", {
        project,
        isLoggedIn
    });
});

// Start server
app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
