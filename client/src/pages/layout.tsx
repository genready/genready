import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ScrollArea } from "@/components/ui/scroll-area";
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
  ArrowLeft,
  Sparkles,
  BarChart3,
  Camera,
  FileText,
  Target,
  Wand2,
  X,
  GripVertical,
  AlertCircle
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Link } from "wouter";

interface AIPrompt {
  id: string;
  name: string;
  description: string;
  isActive: string;
}

interface ReportSection {
  id: string;
  name: string;
  type: 'fixed' | 'prompt';
  icon: string;
  description: string;
  prompts: AIPrompt[];
  position: number;
}

const fixedSections = [
  {
    id: 'header',
    name: 'Report Header',
    type: 'fixed' as const,
    icon: 'FileText',
    description: 'URL input and analysis timestamp',
    prompts: [],
    position: 0
  },
  {
    id: 'scores',
    name: 'AI Readiness Scores',
    type: 'fixed' as const,
    icon: 'BarChart3',
    description: 'Overall score and metric breakdown',
    prompts: [],
    position: 1
  },
  {
    id: 'screenshot',
    name: 'Website Screenshot',
    type: 'fixed' as const,
    icon: 'Camera',
    description: 'Visual preview of the analyzed page',
    prompts: [],
    position: 2
  },
  {
    id: 'ai-view',
    name: 'AI Content View',
    type: 'fixed' as const,
    icon: 'Eye',
    description: 'Markdown content extraction',
    prompts: [],
    position: 3
  },
  {
    id: 'analysis',
    name: 'Detailed Analysis',
    type: 'fixed' as const,
    icon: 'Target',
    description: 'Technical metrics and recommendations',
    prompts: [],
    position: 4
  }
];

const getIcon = (iconName: string) => {
  switch (iconName) {
    case 'FileText': return <FileText className="w-4 h-4" />;
    case 'BarChart3': return <BarChart3 className="w-4 h-4" />;
    case 'Camera': return <Camera className="w-4 h-4" />;
    case 'Eye': return <Eye className="w-4 h-4" />;
    case 'Target': return <Target className="w-4 h-4" />;
    case 'Sparkles': return <Sparkles className="w-4 h-4" />;
    default: return <Wand2 className="w-4 h-4" />;
  }
};

export default function LayoutManager() {
  const [availablePrompts, setAvailablePrompts] = useState<AIPrompt[]>([]);
  const [sections, setSections] = useState<ReportSection[]>(fixedSections);
  const [newSectionName, setNewSectionName] = useState("");
  const [newSectionDescription, setNewSectionDescription] = useState("");
  const { toast } = useToast();
  const { isAdmin } = useAuth();

  // Fetch available AI prompts
  const { data: allPrompts = [], isLoading: promptsLoading } = useQuery({
    queryKey: ["/api/admin/prompts"],
    queryFn: async () => {
      const response = await apiRequest("/api/admin/prompts", "GET");
      return (response as unknown) as AIPrompt[];
    },
    enabled: isAdmin,
  });

  // Fetch current layout configuration
  const { data: layoutConfig, isLoading: configLoading } = useQuery({
    queryKey: ["/api/admin/layout"],
    queryFn: async () => {
      const response = await apiRequest("/api/admin/layout", "GET");
      return response as { sections?: ReportSection[] };
    },
    enabled: isAdmin,
  });

  // Initialize available prompts
  useEffect(() => {
    if (allPrompts.length > 0) {
      // Filter out prompts that are already assigned to sections
      const assignedPromptIds = new Set(
        sections.flatMap(section => section.prompts.map(p => p.id))
      );
      const unassignedPrompts = allPrompts.filter(
        prompt => !assignedPromptIds.has(prompt.id) && prompt.isActive === "true"
      );
      setAvailablePrompts(unassignedPrompts);
    }
  }, [allPrompts, sections]);

  // Load saved configuration
  useEffect(() => {
    if (layoutConfig?.sections) {
      setSections(layoutConfig.sections);
    }
  }, [layoutConfig]);

  // Save layout mutation
  const saveLayoutMutation = useMutation({
    mutationFn: async () => {
      const layoutData = {
        sections: sections.map((section, index) => ({
          ...section,
          position: index,
          prompts: section.prompts || []
        }))
      };
      return apiRequest("/api/admin/layout", "POST", layoutData);
    },
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Layout configuration saved successfully",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/layout"] });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to save layout configuration",
        variant: "destructive",
      });
    },
  });

  const handleDragEnd = (result: DropResult) => {
    const { source, destination } = result;

    if (!destination) return;

    // Dragging between available prompts and sections
    if (source.droppableId === 'available-prompts') {
      if (destination.droppableId === 'available-prompts') {
        // Reordering available prompts
        const newAvailable = Array.from(availablePrompts);
        const [removed] = newAvailable.splice(source.index, 1);
        newAvailable.splice(destination.index, 0, removed);
        setAvailablePrompts(newAvailable);
      } else {
        // Moving prompt from available to a section
        const sectionId = destination.droppableId.replace('section-', '');
        const prompt = availablePrompts[source.index];
        
        setAvailablePrompts(prev => prev.filter(p => p.id !== prompt.id));
        setSections(prev => prev.map(section => {
          if (section.id === sectionId) {
            const newPrompts = [...section.prompts];
            newPrompts.splice(destination.index, 0, prompt);
            return { ...section, prompts: newPrompts };
          }
          return section;
        }));
      }
    } else if (source.droppableId.startsWith('section-')) {
      const sourceSectionId = source.droppableId.replace('section-', '');
      
      if (destination.droppableId === 'available-prompts') {
        // Moving prompt from section back to available
        const sourceSection = sections.find(s => s.id === sourceSectionId);
        if (sourceSection) {
          const prompt = sourceSection.prompts[source.index];
          
          setSections(prev => prev.map(section => {
            if (section.id === sourceSectionId) {
              const newPrompts = [...section.prompts];
              newPrompts.splice(source.index, 1);
              return { ...section, prompts: newPrompts };
            }
            return section;
          }));
          
          const newAvailable = [...availablePrompts];
          newAvailable.splice(destination.index, 0, prompt);
          setAvailablePrompts(newAvailable);
        }
      } else if (destination.droppableId.startsWith('section-')) {
        // Moving prompt between sections
        const destSectionId = destination.droppableId.replace('section-', '');
        const sourceSection = sections.find(s => s.id === sourceSectionId);
        
        if (sourceSection) {
          const prompt = sourceSection.prompts[source.index];
          
          setSections(prev => prev.map(section => {
            if (section.id === sourceSectionId) {
              const newPrompts = [...section.prompts];
              newPrompts.splice(source.index, 1);
              return { ...section, prompts: newPrompts };
            } else if (section.id === destSectionId) {
              const newPrompts = [...section.prompts];
              newPrompts.splice(destination.index, 0, prompt);
              return { ...section, prompts: newPrompts };
            }
            return section;
          }));
        }
      }
    } else if (source.droppableId === 'report-sections' && destination.droppableId === 'report-sections') {
      // Reordering sections
      const newSections = Array.from(sections);
      const [removed] = newSections.splice(source.index, 1);
      newSections.splice(destination.index, 0, removed);
      setSections(newSections);
    }
  };

  const addCustomSection = () => {
    if (!newSectionName.trim()) {
      toast({
        title: "Error",
        description: "Please enter a section name",
        variant: "destructive",
      });
      return;
    }

    const newSection: ReportSection = {
      id: `custom-${Date.now()}`,
      name: newSectionName,
      type: 'prompt',
      icon: 'Sparkles',
      description: newSectionDescription || 'Custom prompt section',
      prompts: [],
      position: sections.length
    };

    setSections([...sections, newSection]);
    setNewSectionName("");
    setNewSectionDescription("");
    
    toast({
      title: "Success",
      description: "Custom section added successfully",
    });
  };

  const removeSection = (sectionId: string) => {
    const section = sections.find(s => s.id === sectionId);
    if (section) {
      // Return prompts to available list
      if (section.prompts.length > 0) {
        setAvailablePrompts(prev => [...prev, ...section.prompts]);
      }
      setSections(prev => prev.filter(s => s.id !== sectionId));
    }
  };

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="p-6">
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                You don't have permission to access this page.
              </AlertDescription>
            </Alert>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (promptsLoading || configLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="p-6">
            <p className="text-center text-slate-600">Loading layout configuration...</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100">
      {/* Header */}
      <div className="bg-white shadow-sm border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-4">
              <Link href="/admin">
                <Button variant="ghost" size="sm">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to Admin
                </Button>
              </Link>
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Layout Manager</h1>
                <p className="text-sm text-slate-600">Drag and drop prompts to customize report sections</p>
              </div>
            </div>
            <Button
              onClick={() => saveLayoutMutation.mutate()}
              disabled={saveLayoutMutation.isPending}
              className="flex items-center space-x-2"
            >
              <Save className="w-4 h-4" />
              <span>Save Layout</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <DragDropContext onDragEnd={handleDragEnd}>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Available Prompts - Left Column */}
            <div className="lg:col-span-1">
              <Card className="sticky top-4">
                <CardHeader>
                  <CardTitle className="flex items-center space-x-2">
                    <Wand2 className="w-5 h-5" />
                    <span>Available AI Prompts</span>
                  </CardTitle>
                  <CardDescription>
                    Drag prompts to report sections
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Droppable droppableId="available-prompts">
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={`min-h-[200px] p-2 rounded-lg transition-colors ${
                          snapshot.isDraggingOver ? 'bg-blue-50' : 'bg-slate-50'
                        }`}
                      >
                        {availablePrompts.length === 0 ? (
                          <p className="text-center text-slate-500 py-8">
                            {allPrompts.length === 0 
                              ? "No prompts created yet" 
                              : "All prompts are assigned"}
                          </p>
                        ) : (
                          availablePrompts.map((prompt, index) => (
                            <Draggable
                              key={prompt.id}
                              draggableId={`prompt-${prompt.id}`}
                              index={index}
                            >
                              {(provided, snapshot) => (
                                <div
                                  ref={provided.innerRef}
                                  {...provided.draggableProps}
                                  {...provided.dragHandleProps}
                                  className={`mb-2 p-3 bg-white rounded-lg border transition-all ${
                                    snapshot.isDragging
                                      ? 'shadow-lg border-blue-400'
                                      : 'border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  <div className="flex items-center space-x-2">
                                    <GripVertical className="w-4 h-4 text-slate-400" />
                                    <div className="flex-1">
                                      <p className="font-medium text-sm text-slate-900">
                                        {prompt.name}
                                      </p>
                                      <p className="text-xs text-slate-600 mt-1">
                                        {prompt.description}
                                      </p>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </Draggable>
                          ))
                        )}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </CardContent>
              </Card>
            </div>

            {/* Report Sections - Right Column */}
            <div className="lg:col-span-2 space-y-4">
              {/* Add Custom Section */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Add Custom Section</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex flex-col sm:flex-row gap-3">
                    <Input
                      placeholder="Section name"
                      value={newSectionName}
                      onChange={(e) => setNewSectionName(e.target.value)}
                    />
                    <Input
                      placeholder="Description (optional)"
                      value={newSectionDescription}
                      onChange={(e) => setNewSectionDescription(e.target.value)}
                    />
                    <Button onClick={addCustomSection}>
                      <Plus className="w-4 h-4 mr-2" />
                      Add Section
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Report Sections List */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center space-x-2">
                    <LayoutIcon className="w-5 h-5" />
                    <span>Report Sections</span>
                  </CardTitle>
                  <CardDescription>
                    Organize sections and assign prompts
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Droppable droppableId="report-sections">
                    {(provided) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className="space-y-4"
                      >
                        {sections.map((section, index) => (
                          <Draggable
                            key={section.id}
                            draggableId={`section-${section.id}`}
                            index={index}
                            isDragDisabled={section.type === 'fixed'}
                          >
                            {(provided, snapshot) => (
                              <div
                                ref={provided.innerRef}
                                {...provided.draggableProps}
                                className={`bg-white rounded-lg border p-4 ${
                                  snapshot.isDragging
                                    ? 'shadow-lg border-blue-400'
                                    : 'border-slate-200'
                                }`}
                              >
                                <div className="flex items-start justify-between mb-3">
                                  <div className="flex items-center space-x-3">
                                    {section.type !== 'fixed' && (
                                      <div {...provided.dragHandleProps}>
                                        <GripVertical className="w-5 h-5 text-slate-400 cursor-move" />
                                      </div>
                                    )}
                                    {getIcon(section.icon)}
                                    <div>
                                      <h3 className="font-semibold text-slate-900">
                                        {section.name}
                                      </h3>
                                      <p className="text-sm text-slate-600">
                                        {section.description}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex items-center space-x-2">
                                    {section.type === 'fixed' ? (
                                      <Badge variant="secondary">Fixed</Badge>
                                    ) : (
                                      <>
                                        <Badge variant="outline">Custom</Badge>
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          onClick={() => removeSection(section.id)}
                                        >
                                          <X className="w-4 h-4" />
                                        </Button>
                                      </>
                                    )}
                                  </div>
                                </div>

                                {/* Prompts Drop Zone */}
                                <Droppable droppableId={`section-${section.id}`}>
                                  {(provided, snapshot) => (
                                    <div
                                      ref={provided.innerRef}
                                      {...provided.droppableProps}
                                      className={`min-h-[60px] p-2 rounded-lg transition-colors ${
                                        snapshot.isDraggingOver
                                          ? 'bg-blue-50 border-2 border-dashed border-blue-300'
                                          : 'bg-slate-50 border-2 border-dashed border-slate-200'
                                      }`}
                                    >
                                      {section.prompts.length === 0 ? (
                                        <p className="text-center text-sm text-slate-500 py-4">
                                          Drop prompts here
                                        </p>
                                      ) : (
                                        <div className="space-y-2">
                                          {section.prompts.map((prompt, promptIndex) => (
                                            <Draggable
                                              key={`${section.id}-${prompt.id}`}
                                              draggableId={`${section.id}-prompt-${prompt.id}`}
                                              index={promptIndex}
                                            >
                                              {(provided, snapshot) => (
                                                <div
                                                  ref={provided.innerRef}
                                                  {...provided.draggableProps}
                                                  {...provided.dragHandleProps}
                                                  className={`p-2 bg-white rounded border flex items-center space-x-2 ${
                                                    snapshot.isDragging
                                                      ? 'shadow-md border-blue-400'
                                                      : 'border-slate-200'
                                                  }`}
                                                >
                                                  <GripVertical className="w-3 h-3 text-slate-400" />
                                                  <Sparkles className="w-3 h-3 text-yellow-500" />
                                                  <div className="flex-1">
                                                    <p className="text-sm font-medium text-slate-800">
                                                      {prompt.name}
                                                    </p>
                                                    <p className="text-xs text-slate-500">
                                                      {prompt.description}
                                                    </p>
                                                  </div>
                                                </div>
                                              )}
                                            </Draggable>
                                          ))}
                                        </div>
                                      )}
                                      {provided.placeholder}
                                    </div>
                                  )}
                                </Droppable>
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </CardContent>
              </Card>
            </div>
          </div>
        </DragDropContext>
      </div>
    </div>
  );
}