const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const { recommend } = require('../services/recommender');

const methods = [
    'traditional',
    'personalized',
    'constraint-aware'
];

const profiles = [
    {
        id: 1,
        category: 'Amigurumi',
        skill: 'beginner',
        budget: 10,
        time: 3,
        tags: ['cute']
    },
    {
        id: 2,
        category: 'Accessories',
        skill: 'beginner',
        budget: 5,
        time: 2,
        tags: ['gift']
    },
    {
        id: 3,
        category: 'Clothing',
        skill: 'intermediate',
        budget: 30,
        time: 15,
        tags: ['summer']
    },
    {
        id: 4,
        category: 'Home Decor',
        skill: 'intermediate',
        budget: 20,
        time: 8,
        tags: ['cozy']
    },
    {
        id: 5,
        category: 'Bags',
        skill: 'expert',
        budget: 40,
        time: 20,
        tags: ['fashion']
    },
    {
        id: 6,
        category: 'Blankets',
        skill: 'expert',
        budget: 60,
        time: 40,
        tags: ['winter']
    },
    {
        id: 7,
        skill: 'beginner',
        budget: 15,
        time: 5,
        tags: ['halloween']
    },
    {
        id: 8,
        skill: 'intermediate',
        budget: 25,
        time: 10,
        tags: ['animals']
    },
    {
        id: 9,
        skill: 'beginner',
        budget: 8,
        time: 2,
        tags: ['pink']
    },
    {
        id: 10,
        skill: 'expert',
        budget: 50,
        time: 30,
        tags: ['christmas']
    },
    {
        id: 11,
        category: 'Clothing',
        skill: 'beginner',
        budget: 10,
        time: 3
    },
    {
        id: 12,
        category: 'Amigurumi',
        skill: 'intermediate',
        budget: 15,
        time: 6,
        tags: ['food', 'cute']
    }
];

const TOP_K = 5;
const RUNS = 100;

const results = [];
const details = [];

// Define relevance independently of ranking scores
function isRelevant(project, profile) {
    const categoryMatch =
        !profile.category ||
        project.category.toLowerCase() ===
        profile.category.toLowerCase();

    const searchable = [
        project.title,
        project.category,
        ...project.tags
    ].map(value => value.toLowerCase());

    const tagMatch =
        !profile.tags ||
        profile.tags.length === 0 ||
        profile.tags.some(tag =>
            searchable.some(value =>
                value.includes(tag.toLowerCase())
            )
        );

    return categoryMatch &&
           tagMatch &&
           project.violations.length === 0;
}

// Test each profile using all three methods
for (const profile of profiles) {
    for (const method of methods) {

        // Warm up the algorithm
        recommend(profile, method);

        const start = performance.now();

        let recommendations;

        for (let run = 0; run < RUNS; run++) {
            recommendations = recommend(profile, method);
        }

        const executionTime =
            (performance.now() - start) / RUNS;

        const topProjects =
            recommendations.slice(0, TOP_K);

        let relevantCount = 0;
        let violatingProjects = 0;
        let totalViolations = 0;

        for (const project of topProjects) {
            const relevant = isRelevant(project, profile);

            if (relevant) {
                relevantCount++;
            }

            if (project.violations.length > 0) {
                violatingProjects++;
            }

            totalViolations += project.violations.length;

            details.push({
                profile: profile.id,
                method,
                project: project.title,
                score: project.score,
                relevant,
                violations: project.violations
            });
        }

        results.push({
            profile: profile.id,
            method,
            precision: relevantCount / TOP_K,
            violationRate: violatingProjects / TOP_K,
            totalViolations,
            executionTime
        });
    }
}

// Calculate average performance
const summary = methods.map(method => {
    const rows = results.filter(
        row => row.method === method
    );

    const average = field =>
        rows.reduce(
            (sum, row) => sum + row[field], 0
        ) / rows.length;

    return {
        method,
        precisionPercent:
            Number((average('precision') * 100).toFixed(2)),
        violationPercent:
            Number((average('violationRate') * 100).toFixed(2)),
        totalViolations:
            rows.reduce(
                (sum, row) => sum + row.totalViolations, 0
            ),
        averageExecutionMs:
            Number(average('executionTime').toFixed(4))
    };
});

// Display results
console.log('\nSIMULATION RESULTS\n');
console.table(summary);

// Save experimental data
const output = {
    configuration: {
        profiles: profiles.length,
        methods: methods.length,
        topK: TOP_K,
        runsPerTest: RUNS
    },
    profiles,
    results,
    summary,
    details
};

fs.writeFileSync(
    path.join(__dirname, 'results.json'),
    JSON.stringify(output, null, 4)
);

console.log('\nResults saved to research/results.json');
