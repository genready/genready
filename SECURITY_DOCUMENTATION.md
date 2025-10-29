# Security Features Documentation

## Overview

This application includes comprehensive security features designed to protect against various attack vectors, monitor suspicious activities, and provide administrators with powerful tools for security management.

## Core Security Components

### 1. IP Blocking Service

The IP blocking service tracks violations and automatically blocks IPs based on configurable thresholds.

**Features:**
- Automatic blocking based on violation severity and frequency
- Temporary and permanent blocking options
- IPv6 support
- Violation history tracking
- Configurable thresholds

**Configuration:**
```javascript
{
  maxViolations: {
    low: 10,      // Max low severity violations before blocking
    medium: 5,    // Max medium severity violations
    high: 3,      // Max high severity violations  
    critical: 1   // Max critical violations (instant block)
  },
  blockDuration: {
    temporary: 24, // Hours for temporary blocks
    permanent: 30  // Days for permanent blocks
  },
  autoBlockThreshold: 100 // Total severity score to trigger auto-block
}
```

### 2. Enhanced Security Logging

All security events are logged to the database with detailed context for forensic analysis.

**Event Types:**
- `login_failure` - Failed authentication attempts
- `login_success` - Successful authentications
- `sql_injection` - SQL injection attempts detected
- `xss_attempt` - Cross-site scripting attempts
- `csrf_attempt` - CSRF attacks detected
- `path_traversal` - Directory traversal attempts
- `rate_limit` - Rate limit violations
- `unauthorized_access` - Access to protected resources
- `suspicious_activity` - General suspicious behavior
- `brute_force` - Brute force attack patterns
- And more...

**Severity Levels:**
- `info` - Informational events
- `warning` - Potentially concerning events
- `error` - Security violations
- `critical` - Severe security threats

### 3. Pattern-Based Attack Detection

The system includes pre-configured patterns for detecting common attacks:

**Attack Categories:**
- SQL Injection (UNION SELECT, DROP TABLE, time-based, etc.)
- XSS (script tags, event handlers, javascript: protocol)
- Path Traversal (../, encoded patterns, sensitive files)
- Command Injection (shell commands, backticks)
- XXE (DOCTYPE, ENTITY declarations)
- LDAP Injection
- NoSQL Injection
- CSRF (referrer validation)
- Malicious File Uploads

Each pattern has a threat score, and the system recommends actions based on cumulative scores:
- Score < 50: Allow request
- Score 50-99: Monitor and log
- Score >= 100: Block request

### 4. Alert System

Automated alerts notify administrators of critical security events.

**Alert Types:**
- **Threshold Alerts**: Trigger when metrics exceed limits
- **Frequency Alerts**: Trigger on repeated events within time windows
- **Pattern Alerts**: Trigger on specific attack patterns
- **Combination Alerts**: Complex conditions with multiple criteria

**Default Alerts:**
- Critical Attack Detected
- High Rate of Failed Logins (10+ in 5 minutes)
- Brute Force Attack (20+ failures in 10 minutes)
- Multiple Attack Types from Same IP
- SQL Injection Campaign
- XSS Attack Wave
- Unusual Traffic Spike
- High Error Rate

**Notification Channels:**
- Console logging
- Database records
- Email (configurable)
- Webhooks (configurable)

## API Endpoints

### Security Admin API

All endpoints require admin authentication.

#### IP Management

- `GET /api/security/ips/blocked` - Get all blocked IPs
- `GET /api/security/ips/:ipAddress` - Get IP details and violations
- `POST /api/security/ips/block` - Manually block an IP
- `POST /api/security/ips/unblock` - Unblock an IP
- `GET /api/security/ips/stats` - Get IP blocking statistics

#### Security Logs

- `GET /api/security/logs` - Get recent security logs with filters
- `GET /api/security/logs/stats` - Get log statistics
- `POST /api/security/logs/resolve` - Mark logs as resolved

#### Attack Patterns

- `GET /api/security/patterns/stats` - Get pattern detection statistics
- `POST /api/security/patterns` - Add custom attack pattern
- `PATCH /api/security/patterns/:id` - Update pattern

#### Alerts

- `GET /api/security/alerts/stats` - Get alert statistics
- `POST /api/security/alerts` - Create custom alert
- `PATCH /api/security/alerts/:id` - Update alert
- `DELETE /api/security/alerts/:id` - Delete alert
- `POST /api/security/alerts/:id/trigger` - Manually trigger alert

#### Dashboard

- `GET /api/security/dashboard` - Get comprehensive security dashboard data

#### Maintenance

- `POST /api/security/maintenance/cleanup` - Clean up old security data

## Integration with Application

### Middleware Stack

The security features are integrated through a middleware stack:

```javascript
app.use(...createSecurityMiddlewareStack());
```

This includes:
1. IP blocking checks
2. Attack detection
3. Security event logging

### Rate Limiting Integration

Rate limiters automatically report violations to the security system:

```javascript
handler: async (req, res) => {
  await handleRateLimitViolation(req);
  // ... handle rate limit
}
```

### Authentication Integration

Authentication events are automatically logged:

```javascript
// On login failure
await handleAuthFailure(req, reason);

// On login success
await handleAuthSuccess(req, userId);
```

## Security Best Practices

### 1. Regular Monitoring

- Review security dashboard daily
- Investigate critical alerts immediately
- Check for patterns in failed authentications
- Monitor blocked IPs for false positives

### 2. Threshold Tuning

Adjust thresholds based on your traffic patterns:
- Increase limits for high-traffic applications
- Decrease for stricter security
- Monitor false positive rates

### 3. Pattern Updates

- Regularly review attack pattern effectiveness
- Add custom patterns for application-specific threats
- Disable patterns causing false positives

### 4. Data Retention

- Run cleanup regularly to manage database size
- Keep security logs for compliance requirements
- Archive old data before deletion if needed

### 5. Response Procedures

**For Critical Alerts:**
1. Check security dashboard immediately
2. Review attack patterns and affected IPs
3. Verify if legitimate users are affected
4. Block malicious IPs if not auto-blocked
5. Review and patch any vulnerabilities

**For Suspicious Activity:**
1. Monitor the IP for escalation
2. Check user account if authenticated
3. Review similar patterns from other IPs
4. Consider temporary blocking if behavior continues

## Database Schema

### Security Tables

- `ip_blocks` - IP blocking records and violations
- `security_logs` - Comprehensive security event logs
- `attack_patterns` - Configurable attack detection patterns
- `security_alerts` - Alert configurations and trigger history

## Environment Variables

No additional environment variables are required. The system uses the existing database connection.

## Testing Security Features

### 1. Test Attack Detection

Send requests with attack patterns:
```bash
# SQL Injection test
curl "http://localhost:5000/api/analyze?url=test' OR '1'='1"

# XSS test
curl -X POST http://localhost:5000/api/analyze \
  -H "Content-Type: application/json" \
  -d '{"url": "<script>alert(1)</script>"}'
```

### 2. Test Rate Limiting

Exceed rate limits to trigger violations:
```bash
# Send many requests quickly
for i in {1..100}; do
  curl http://localhost:5000/api/analyze
done
```

### 3. Test IP Blocking

1. Trigger violations to get auto-blocked
2. Manually block IP via admin API
3. Verify blocked requests return 403

### 4. Manual Alert Testing

Trigger alerts manually:
```bash
curl -X POST http://localhost:5000/api/security/alerts/{alertId}/trigger \
  -H "Authorization: Bearer {adminToken}"
```

## Troubleshooting

### Common Issues

**1. IPs not getting blocked:**
- Check violation thresholds in configuration
- Verify IP extraction is working (proxy headers)
- Check database connectivity

**2. Too many false positives:**
- Review and adjust attack patterns
- Increase thresholds for auto-blocking
- Add legitimate patterns to allowlist

**3. Alerts not triggering:**
- Check alert cooldown periods
- Verify alert conditions match your events
- Check notification channel configuration

**4. Performance issues:**
- Run cleanup to reduce database size
- Optimize pattern matching (disable unused patterns)
- Consider archiving old security logs

## Security Hardening Recommendations

1. **Enable all security middleware** - Don't skip any layers
2. **Configure email/webhook alerts** - Get real-time notifications
3. **Regular security audits** - Review logs weekly
4. **Keep patterns updated** - Add new attack vectors as discovered
5. **Test incident response** - Practice handling security events
6. **Document custom rules** - Maintain clear documentation of customizations
7. **Monitor performance impact** - Ensure security doesn't affect UX
8. **Implement log rotation** - Manage database growth
9. **Secure admin endpoints** - Use strong authentication for admin APIs
10. **Regular backups** - Backup security logs and configurations

## Compliance

The security system helps with various compliance requirements:
- **PCI DSS** - Log authentication, track access attempts
- **GDPR** - Security event logging, data protection
- **HIPAA** - Access controls, audit trails
- **SOC 2** - Security monitoring, incident response

Always consult with compliance experts for specific requirements.

## Support

For issues or questions about security features:
1. Check this documentation
2. Review security logs for details
3. Test in development environment first
4. Document any custom modifications

Remember: Security is an ongoing process, not a one-time setup. Regular monitoring and updates are essential for maintaining a secure application.