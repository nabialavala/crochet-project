const projects = require('../data/projects.json');

const levels = {
    beginner: 1,
    intermediate: 2,
    expert: 3
};

const factors = ['category', 'skill', 'budget', 'time', 'tags'];

const equalWeights = {
    category: 1,
    skill: 1,
    budget: 1,
    time: 1,
    tags: 1
};

const defaultWeights = {
    category: 2,
    skill: 3,
    budget: 3,
    time: 3,
    tags: 2
};

const normalize = value => String(value ?? '').trim().toLowerCase();

const terms = value => (
    Array.isArray(value) ? value : String(value ?? '').split(',')
).map(normalize).filter(Boolean);

// Validate budget and time limits
function limit(value) {
    if (value == null || String(value).trim() === '') {
        return Infinity;
    }

    const n = Number(value);

    if (!Number.isFinite(n) || n < 0) {
        throw new Error('Invalid budget or time limit');
    }

    return n;
}

// Fuzzy membership function for constraints
function limitMembership(value, maximum) {
    return value <= maximum ? 1 : maximum / value;
}

// Match project titles, categories, and tags
function matchesTerm(project, term) {
    const searchable = [
        project.title,
        project.category,
        ...project.tags
    ].map(normalize);

    return searchable.some(value => value.includes(term));
}

// Search projects using keywords
function searchProjects(query, catalog = projects) {
    const words = normalize(query).split(/\s+/).filter(Boolean);

    return catalog.filter(project =>
        words.every(word => matchesTerm(project, word))
    );
}

// Evaluate the five recommendation factors
function evaluate(project, preferences = {}) {
    const category = normalize(preferences.category);
    const skillName = normalize(preferences.skill);
    const skill = skillName ? levels[skillName] : 3;

    if (!skill) {
        throw new Error('Invalid skill level');
    }

    const budget = limit(preferences.budget);
    const time = limit(preferences.time);
    const tags = terms(preferences.tags);
    const difficulty = levels[normalize(project.difficulty)];

    const scores = {
        category:
            !category ||
            category === 'all' ||
            category === normalize(project.category) ? 1 : 0,

        skill: limitMembership(difficulty, skill),

        budget: limitMembership(project.estimatedCost, budget),

        time: limitMembership(project.estimatedHours, time),

        tags: tags.length
            ? tags.filter(tag => matchesTerm(project, tag)).length / tags.length
            : 1
    };

    const active = {
        category: !!category && category !== 'all',
        skill: !!skillName,
        budget: Number.isFinite(budget),
        time: Number.isFinite(time),
        tags: tags.length > 0
    };

    const violations = [];

    if (difficulty > skill) {
        violations.push('skill');
    }

    if (project.estimatedCost > budget) {
        violations.push('budget');
    }

    if (project.estimatedHours > time) {
        violations.push('time');
    }

    return { scores, active, violations };
}

// Calculate the weighted fuzzy score
function weightedScore(scores, active, weights) {
    let total = 0;
    let weightTotal = 0;

    for (const factor of factors) {
        if (!active[factor]) {
            continue;
        }

        const weight = Number(weights[factor]);

        if (!Number.isFinite(weight) || weight < 0) {
            throw new Error('Invalid weight');
        }

        total += scores[factor] * weight;
        weightTotal += weight;
    }

    return weightTotal ? total / weightTotal : 1;
}

// Generate and rank project recommendations
function recommend(
    preferences = {},
    method = 'constraint-aware',
    catalog = projects
) {
    if (![
        'traditional',
        'personalized',
        'constraint-aware'
    ].includes(method)) {
        throw new Error('Unknown recommendation method');
    }

    const weights = method === 'traditional'
        ? equalWeights
        : { ...defaultWeights, ...preferences.weights };

    return catalog.map(project => {
        const { scores, active, violations } =
            evaluate(project, preferences);

        const baseScore = weightedScore(scores, active, weights);

        let score;

        // Traditional and personalized fuzzy methods
        if (method !== 'constraint-aware') {
            score = baseScore;
        }

        // Constraint-aware method: penalize violations
        else if (violations.length) {
            score = 0.49 * baseScore / violations.length;
        }

        // Prioritize projects satisfying all constraints
        else {
            score = 0.5 + 0.5 * baseScore;
        }

        return {
            ...project,
            score,
            baseScore,
            membership: scores,
            violations
        };

    }).sort((a, b) => b.score - a.score || a.id - b.id);
}

module.exports = {
    recommend,
    evaluate,
    searchProjects
};
