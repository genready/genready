import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { 
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { 
  DragDropContext, 
  Droppable, 
  Draggable,
  DropResult
} from "@hello-pangea/dnd";
import { 
  Layout as LayoutIcon, 
  Move, 
  Plus, 
  Trash2, 
  Save,
  Eye,
  Settings,
  Sparkles,
  BarChart3,
  Camera,
  FileText,
  Target
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Link } from "wouter";

interface LayoutSection {
  id: string;
  name: string;
  type: 'fixed' | 'prompt-group' | 'single-prompt';
  icon: React.ReactNode;
  description: string;
  promptIds?: string[];
  position: number;
}

interface AIPrompt {
  id: string;
  name: string;
  description: string;
  isActive: string;
}

const defaultSections: LayoutSection[] = [
  {
    id: 'header',
    name: 'Report Header',
    type: 'fixed',
    icon: <FileText className="w-4 h-4" />,
    description: 'URL input and analysis timestamp',
    position: 0
  },
  {
    id: 'scores',
    name: 'AI Readiness Scores',
    type: 'fixed',
    icon: <BarChart3 className="w-4 h-4" />,
    description: 'Overall score and metric breakdown',
    position: 1
  },
  {
    id: 'screenshot',
    name: 'Website Screenshot',
    type: 'fixed',
    icon: <Camera className="w-4 h-4" />,
    description: 'Visual preview of the analyzed page',
    position: 2
  },
  {
    id: 'ai-view',
    name: 'AI Content View',
    type: 'fixed',
    icon: <Eye className="w-4 h-4" />,
    description: 'Markdown content extraction',
    position: 3
  },
  {
    id: 'analysis',
    name: 'Detailed Analysis',
    type: 'fixed',
    icon: <Target className="w-4 h-4" />,
    description: 'Technical metrics and recommendations',
    position: 4
  }
];

export default function LayoutManager() {
  const [sections, setSections] = useState<LayoutSection[]>(defaultSections);
  const [selectedPrompts, setSelectedPrompts] = useState<Record<string, string[]>>({});
  const { toast } = useToast();
  const { isAdmin } = useAuth();

  // Fetch available AI prompts
  const { data: prompts = [] } = useQuery({
    queryKey: ["/api/admin/prompts"],
    queryFn: () => apiRequest("/api/admin/prompts", "GET") as Promise<AIPrompt[]>,
    enabled: isAdmin,
  });

  // Fetch current layout configuration
  const { data: layoutConfig } = useQuery({
    queryKey: ["/api/admin/layout"],
    queryFn: () => apiRequest("/api/admin/layout", "GET"),
    enabled: isAdmin,
  });

  // Load layout configuration when available
  useEffect(() => {
    if (layoutConfig) {
      if (layoutConfig.sections) {
        setSections(layoutConfig.sections);
      }
      if (layoutConfig.promptPositions) {
        setSelectedPrompts(layoutConfig.promptPositions);
      }
    }
  }, [layoutConfig]);

  // Save layout configuration
  const saveLayout = useMutation({
    mutationFn: async () => {
      return apiRequest("/api/admin/layout", "POST", {
        sections,
        promptPositions: selectedPrompts
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/layout"] });
      toast({
        title: "Layout Saved",
        description: "Report layout configuration has been saved successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Save Failed",
        description: "Failed to save layout configuration.",
        variant: "destructive",
      });
    },
  });

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Card className="w-full max-w-md">
          <CardContent className="p-6 text-center">
            <Settings className="w-12 h-12 text-slate-400 mx-auto mb-4" />
            <h2 className="text-lg font-semibold text-slate-900 mb-2">Access Denied</h2>
            <p className="text-slate-600 mb-4">Only administrators can access the layout manager.</p>
            <Button asChild>
              <Link href="/">Go Home</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleDragEnd = (result: DropResult) => {
    if (!result.destination) return;

    const newSections = Array.from(sections);
    const [reorderedSection] = newSections.splice(result.source.index, 1);
    newSections.splice(result.destination.index, 0, reorderedSection);

    // Update positions
    const updatedSections = newSections.map((section, index) => ({
      ...section,
      position: index
    }));

    setSections(updatedSections);
  };

  const addPromptSection = () => {
    const newSection: LayoutSection = {
      id: `prompt-section-${Date.now()}`,
      name: 'AI Prompt Results',
      type: 'prompt-group',
      icon: <Sparkles className="w-4 h-4" />,
      description: 'Custom AI analysis results',
      promptIds: [],
      position: sections.length
    };
    setSections([...sections, newSection]);
  };

  const removeSection = (sectionId: string) => {
    setSections(sections.filter(s => s.id !== sectionId));
    const { [sectionId]: removed, ...rest } = selectedPrompts;
    setSelectedPrompts(rest);
  };

  const updateSectionPrompts = (sectionId: string, promptIds: string[]) => {
    setSelectedPrompts({
      ...selectedPrompts,
      [sectionId]: promptIds
    });
  };

  const getSectionIcon = (section: LayoutSection) => {
    if (section.type === 'prompt-group' || section.type === 'single-prompt') {
      return <Sparkles className="w-4 h-4" />;
    }
    return section.icon;
  };

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center space-x-3">
              <LayoutIcon className="w-6 h-6 text-primary" />
              <div>
                <h1 className="text-xl font-bold text-slate-900">Layout Manager</h1>
                <p className="text-xs text-slate-500">Configure report section positioning</p>
              </div>
            </div>
            <div className="flex items-center space-x-4">
              <Button
                onClick={() => saveLayout.mutate()}
                disabled={saveLayout.isPending}
                className="flex items-center space-x-2"
              >
                <Save className="w-4 h-4" />
                <span>{saveLayout.isPending ? 'Saving...' : 'Save Layout'}</span>
              </Button>
              <Button variant="outline" asChild>
                <Link href="/admin">Back to Admin</Link>
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Section Order */}
          <div className="lg:col-span-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  <span>Report Section Order</span>
                  <Button
                    onClick={addPromptSection}
                    size="sm"
                    className="flex items-center space-x-1"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Prompt Section</span>
                  </Button>
                </CardTitle>
                <p className="text-sm text-slate-600">
                  Drag and drop to reorder sections in the analysis report
                </p>
              </CardHeader>
              <CardContent>
                <DragDropContext onDragEnd={handleDragEnd}>
                  <Droppable droppableId="sections">
                    {(provided) => (
                      <div
                        {...provided.droppableProps}
                        ref={provided.innerRef}
                        className="space-y-3"
                      >
                        {sections
                          .sort((a, b) => a.position - b.position)
                          .map((section, index) => (
                            <Draggable
                              key={section.id}
                              draggableId={section.id}
                              index={index}
                            >
                              {(provided, snapshot) => (
                                <div
                                  ref={provided.innerRef}
                                  {...provided.draggableProps}
                                  className={`bg-white border border-slate-200 rounded-lg p-4 ${
                                    snapshot.isDragging ? 'shadow-lg' : ''
                                  }`}
                                >
                                  <div className="flex items-center justify-between">
                                    <div className="flex items-center space-x-3">
                                      <div
                                        {...provided.dragHandleProps}
                                        className="text-slate-400 hover:text-slate-600 cursor-grab"
                                      >
                                        <Move className="w-4 h-4" />
                                      </div>
                                      {getSectionIcon(section)}
                                      <div>
                                        <h4 className="font-medium text-slate-900">
                                          {section.name}
                                        </h4>
                                        <p className="text-sm text-slate-600">
                                          {section.description}
                                        </p>
                                      </div>
                                    </div>
                                    <div className="flex items-center space-x-2">
                                      <Badge variant="outline">
                                        Position {index + 1}
                                      </Badge>
                                      {section.type !== 'fixed' && (
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          onClick={() => removeSection(section.id)}
                                          className="text-red-600 hover:text-red-700"
                                        >
                                          <Trash2 className="w-4 h-4" />
                                        </Button>
                                      )}
                                    </div>
                                  </div>

                                  {/* Prompt Selection for Prompt Sections */}
                                  {(section.type === 'prompt-group' || section.type === 'single-prompt') && (
                                    <div className="mt-4 pt-4 border-t border-slate-200">
                                      <Label className="text-sm font-medium text-slate-700 mb-2 block">
                                        Select AI Prompts for this section:
                                      </Label>
                                      <div className="space-y-2">
                                        {prompts.filter(p => p.isActive === 'true').map(prompt => (
                                          <label key={prompt.id} className="flex items-center space-x-2">
                                            <input
                                              type="checkbox"
                                              checked={(selectedPrompts[section.id] || []).includes(prompt.id)}
                                              onChange={(e) => {
                                                const currentPrompts = selectedPrompts[section.id] || [];
                                                if (e.target.checked) {
                                                  updateSectionPrompts(section.id, [...currentPrompts, prompt.id]);
                                                } else {
                                                  updateSectionPrompts(section.id, currentPrompts.filter(id => id !== prompt.id));
                                                }
                                              }}
                                              className="rounded border-slate-300 text-primary focus:ring-primary"
                                            />
                                            <div>
                                              <span className="text-sm font-medium text-slate-900">{prompt.name}</span>
                                              <p className="text-xs text-slate-600">{prompt.description}</p>
                                            </div>
                                          </label>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </Draggable>
                          ))}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </DragDropContext>
              </CardContent>
            </Card>
          </div>

          {/* Layout Preview */}
          <div>
            <Card>
              <CardHeader>
                <CardTitle>Layout Preview</CardTitle>
                <p className="text-sm text-slate-600">
                  How the report will appear to users
                </p>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {sections
                    .sort((a, b) => a.position - b.position)
                    .map((section, index) => (
                      <div
                        key={section.id}
                        className="bg-slate-50 border border-slate-200 rounded p-3"
                      >
                        <div className="flex items-center space-x-2 mb-1">
                          {getSectionIcon(section)}
                          <span className="text-sm font-medium text-slate-900">
                            {section.name}
                          </span>
                          <Badge variant="secondary" className="text-xs">
                            {index + 1}
                          </Badge>
                        </div>
                        {(section.type === 'prompt-group' || section.type === 'single-prompt') && 
                         selectedPrompts[section.id]?.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {selectedPrompts[section.id].map(promptId => {
                              const prompt = prompts.find(p => p.id === promptId);
                              return prompt ? (
                                <div key={promptId} className="text-xs text-slate-600 flex items-center space-x-1">
                                  <Sparkles className="w-3 h-3" />
                                  <span>{prompt.name}</span>
                                </div>
                              ) : null;
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              </CardContent>
            </Card>

            {/* Quick Stats */}
            <Card className="mt-6">
              <CardHeader>
                <CardTitle>Layout Statistics</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="flex justify-between">
                    <span className="text-sm text-slate-600">Total Sections:</span>
                    <Badge variant="outline">{sections.length}</Badge>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-slate-600">Prompt Sections:</span>
                    <Badge variant="outline">
                      {sections.filter(s => s.type === 'prompt-group' || s.type === 'single-prompt').length}
                    </Badge>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-slate-600">Active Prompts:</span>
                    <Badge variant="outline">
                      {Object.values(selectedPrompts).flat().length}
                    </Badge>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}