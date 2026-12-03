'use strict';
const express = require('express');
const { csrfGuard } = require('../http/security');
const { requireAuth } = require('../auth/requireAuth');
const { createEmailProvider } = require('../email/provider');
const { createAuthService } = require('../modules/auth/auth.service');
const { authRouter } = require('../modules/auth/auth.routes');
const { createUsersService } = require('../modules/users/users.service');
const { usersRouter } = require('../modules/users/users.routes');
const { createTasksService } = require('../modules/tasks/tasks.service');
const { tasksRouter } = require('../modules/tasks/tasks.routes');
const { createDependenciesService } = require('../modules/tasks/dependencies');
const { createTimerService } = require('../modules/timer/timer.service');
const { timerRouter } = require('../modules/timer/timer.routes');
const { createSessionsService } = require('../modules/sessions/sessions.service');
const { sessionsRouter } = require('../modules/sessions/sessions.routes');
const { createDashboardService } = require('../modules/dashboard/dashboard.service');
const { dashboardRouter } = require('../modules/dashboard/dashboard.routes');
const { createAppointmentsService } = require('../modules/planner/appointments.service');
const { appointmentsRouter, unavailableRouter } = require('../modules/planner/appointments.routes');
const { createPostponeService } = require('../modules/planner/postpone.service');
const { postponeRouter } = require('../modules/planner/planner.routes');
const { createPlanService } = require('../modules/plan/plan.service');
const { planRouter } = require('../modules/plan/plan.routes');
const { createInsightsService } = require('../modules/insights/insights.service');
const { insightsRouter } = require('../modules/insights/insights.routes');

/** All database-backed routes (mounted at /api/v1 only when a Prisma client is supplied to createApp). */
function createDbRouter({ prisma, config, mlClient, emailProvider = createEmailProvider(config), now }) {
  const authenticate = requireAuth({ prisma, config });
  const usersService = createUsersService({ prisma });
  const router = express.Router();
  router.use(csrfGuard(config.cors.allowedOrigins));
  router.use('/auth', authRouter({ service: createAuthService({ prisma, config, emailProvider, now }), usersService, config, authenticate }));
  router.use('/users', usersRouter({ service: usersService, authenticate }));
  const appointmentsService = createAppointmentsService({ prisma });
  const tasksService = createTasksService({ prisma, now, appointments: appointmentsService });
  const planService = createPlanService({ prisma, mlClient, tasksService, now });
  // Any change to what the plan depends on marks the stored plan out of date (cheap: no ML call). The Recommendations page then replans.
  const markStale = (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'OPTIONS') res.on('finish', () => { if (res.statusCode < 300 && req.auth && req.auth.userId) planService.markStale(req.auth.userId).catch(() => {}); });
    next();
  };
  router.use(['/tasks', '/appointments', '/unavailable-periods', '/users/preferences'], markStale);
  router.use('/tasks', postponeRouter({ service: createPostponeService({ prisma, now }), authenticate }));
  router.use('/appointments', appointmentsRouter({ service: appointmentsService, authenticate }));
  router.use('/unavailable-periods', unavailableRouter({ service: appointmentsService, authenticate }));
  router.use('/tasks', tasksRouter({ service: tasksService, dependencies: createDependenciesService({ prisma }), authenticate }));
  router.use('/plan', planRouter({ service: planService, authenticate }));
  router.use('/sessions', sessionsRouter({ service: createSessionsService({ prisma }), authenticate }));
  router.use('/focus-timers', timerRouter({ service: createTimerService({ prisma, now }), authenticate }));
  router.use('/dashboard', dashboardRouter({ service: createDashboardService({ prisma, now, planSummary: (userId) => planService.summary(userId) }), authenticate }));
  router.use('/insights', insightsRouter({ service: createInsightsService({ prisma, now }), authenticate }));
  return router;
}
module.exports = { createDbRouter };
