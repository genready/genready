import { BaseAIProvider } from './base';
import { AIAnalysisInput, AIAnalysisResult } from '../types';

export class MockAIProvider extends BaseAIProvider {
  name = 'Mock AI Provider';

  isConfigured(): boolean {
    return true; // Mock provider is always available
  }

  async analyzeContent(input: AIAnalysisInput): Promise<AIAnalysisResult> {
    // Simulate processing time
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    // Generate varied mock data based on content characteristics
    const contentLength = input.textContent.length;
    const hasStructure = input.textContent.includes('#') || input.textContent.includes('<h');
    const hasContactInfo = input.textContent.toLowerCase().includes('contact') || 
                          input.textContent.toLowerCase().includes('email') ||
                          input.textContent.toLowerCase().includes('phone');
    
    // Adjust scores based on content characteristics
    const clarityScore = hasStructure ? 8.2 : 6.5;
    const expertiseScore = contentLength > 2000 ? 8.5 : 7.0;
    const trustScore = hasContactInfo ? 8.0 : 6.5;
    
    const mockResult = {
      llm_inferred_site_type: this.inferSiteType(input.textContent),
      llm_clarity_assessment: {
        score: clarityScore,
        explanation: hasStructure 
          ? "Content is well-structured with clear headings and logical flow. Language is accessible while maintaining professional tone."
          : "Content could benefit from better structure and clearer headings for improved readability."
      },
      llm_eeat_assessment: {
        expertise_score: expertiseScore,
        experience_score: 7.8,
        authoritativeness_score: 8.0,
        trustworthiness_score: trustScore,
        overall_score: (expertiseScore + 7.8 + 8.0 + trustScore) / 4,
        explanation: hasContactInfo
          ? "Strong demonstration of subject matter expertise with good credential indicators. Contact information enhances trustworthiness."
          : "Good demonstration of expertise. Could benefit from more author bio information and contact details."
      },
      llm_helpful_content_assessment: {
        score: 8.5,
        explanation: "Content effectively addresses user intent with practical information and clear value proposition."
      },
      content_optimization_suggestions: this.generateSuggestions(input.textContent)
    };

    return this.validateResult(mockResult);
  }

  private inferSiteType(content: string): string {
    const lowerContent = content.toLowerCase();
    
    if (lowerContent.includes('product') || lowerContent.includes('buy') || lowerContent.includes('cart')) {
      return "E-commerce";
    } else if (lowerContent.includes('blog') || lowerContent.includes('article')) {
      return "Blog/News";
    } else if (lowerContent.includes('service') || lowerContent.includes('business')) {
      return "Business/Professional Services";
    } else if (lowerContent.includes('learn') || lowerContent.includes('course') || lowerContent.includes('education')) {
      return "Educational";
    } else if (lowerContent.includes('portfolio') || lowerContent.includes('work') || lowerContent.includes('project')) {
      return "Portfolio/Personal";
    } else {
      return "Business/Professional Services";
    }
  }

  private generateSuggestions(content: string): string[] {
    const suggestions: string[] = [];
    const lowerContent = content.toLowerCase();

    if (!lowerContent.includes('author') && !lowerContent.includes('by ')) {
      suggestions.push("Include author bio sections to improve E-A-T signals");
    }
    
    if (!lowerContent.includes('faq') && !lowerContent.includes('question')) {
      suggestions.push("Consider adding FAQ section for common user queries");
    }
    
    if (content.length < 1000) {
      suggestions.push("Expand content with more detailed explanations and examples");
    }
    
    if (!lowerContent.includes('image') && !lowerContent.includes('video')) {
      suggestions.push("Add more multimedia elements to enhance engagement");
    }
    
    if (!lowerContent.includes('contact') && !lowerContent.includes('email')) {
      suggestions.push("Add clear contact information to build trust");
    }

    // Always provide at least a few suggestions
    if (suggestions.length === 0) {
      suggestions.push(
        "Optimize headings for better structure",
        "Add internal links to related content",
        "Include call-to-action elements"
      );
    }

    return suggestions.slice(0, 5); // Limit to 5 suggestions
  }

  async generateCustomAnalysis(textContent: string, prompt: string): Promise<string> {
    // Simulate processing time
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    // Replace placeholders in the prompt with actual content
    const finalPrompt = prompt.replace('{{content}}', textContent);
    
    // Generate a mock response based on the prompt
    if (finalPrompt.toLowerCase().includes('summarize') || finalPrompt.toLowerCase().includes('summary')) {
      // Mock summary response
      const wordCount = textContent.split(/\s+/).length;
      const sentences = textContent.split(/[.!?]+/).filter(s => s.trim()).slice(0, 3);
      const topics = ['business', 'technology', 'services', 'professional', 'digital'];
      const randomTopic = topics[Math.floor(Math.random() * topics.length)];
      
      return `This ${randomTopic} content discusses key aspects of the subject matter, covering approximately ${wordCount} words of detailed information and insights.`;
    } else if (finalPrompt.toLowerCase().includes('analyze')) {
      return "Analysis: The content demonstrates comprehensive coverage of the topic with clear structure and engaging presentation. Key strengths include detailed explanations and practical examples.";
    } else if (finalPrompt.toLowerCase().includes('evaluate')) {
      return "Evaluation: The content meets professional standards with well-organized information and effective communication of core concepts. Improvements could include additional visual elements.";
    } else {
      // Default response for other prompts
      return "Content processed successfully. The material presents relevant information in a structured format suitable for the intended audience.";
    }
  }
}